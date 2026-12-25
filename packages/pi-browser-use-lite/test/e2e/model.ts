// Manual only. This runner uses the existing Vivaldi bridge and real model quota.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	createAgentSession,
	DefaultResourceLoader,
	getAgentDir,
	ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { resolveLiveModel } from "../../../../scripts/live-pi.mjs";
import { Bridge } from "../../src/bridge/index.ts";
import {
	CONFIG_FILE_NAME,
	CONFIG_SUBPATH,
	HOST_VERSION,
	loadConfig,
} from "../../src/config/index.ts";
import browser from "../../src/index.ts";
import { denial, MAX_CALLS, MAX_TURNS, TASK_TIMEOUT_MS } from "./policy.ts";
import { correct, startSite, type Task, tasks } from "./site.ts";

const args = process.argv.slice(2);
for (const arg of args)
	assert(
		tasks.some((t) => t === arg),
		`available tasks: ${tasks.join(", ")}`,
	);
const selected = tasks.filter((t) => !args.length || args.includes(t));
const { port } = loadConfig(getAgentDir()).bridge;
const bridge = new Bridge({ port, hostVersion: HOST_VERSION });
const reports = fileURLToPath(new URL("../../../../.tmp/", import.meta.url));
await mkdir(reports, { recursive: true });
const dir = await mkdtemp(join(reports, "browser-e2e-"));
console.log("Reports:", dir);
const cwd = await mkdtemp(join(tmpdir(), "pi-browser-e2e-"));
const previous = process.env.PI_CODING_AGENT_DIR;
// Resolve before isolating PI_CODING_AGENT_DIR so Pi defaults come from the user.
const { model, modelRuntime } = await resolveLiveModel(
	{ SettingsManager, ModelRuntime, getAgentDir },
	cwd,
);

async function preflight() {
	const state = await bridge.describe();
	assert(
		state.mode === "client" &&
			state.connected &&
			state.extensionVersion === HOST_VERSION,
		"Need an existing idle Vivaldi bridge with the matching unpacked extension. Run /chrome status first.",
	);
	assert(
		!state.pendingCommands && !state.queuedCommands,
		"Browser bridge busy",
	);
}

async function run(task: Task) {
	const site = await startSite(task);
	const log = {
		task,
		model: `${model?.provider}/${model?.id}`,
		extension: HOST_VERSION,
		prompt: `打开 ${site.url} 。${site.goal}`,
		expected: site.expected,
		expectedEvents: site.expectedEvents,
		events: site.events,
		visits: 0,
		turns: 0,
		calls: 0,
		tokens: 0,
		ms: 0,
		answer: "",
		errors: [] as string[],
		trace: [] as unknown[],
		passed: false,
	};
	const start = Date.now();
	try {
		await preflight();
		const { tools } = loadConfig(cwd);
		let attempts = 0;
		const settingsManager = SettingsManager.inMemory({
			cacheWarming: "off",
			retry: { enabled: false, provider: { maxRetries: 0 } },
			compaction: { enabled: false },
		});
		const resourceLoader = new DefaultResourceLoader({
			cwd,
			agentDir: cwd,
			settingsManager,
			noExtensions: true,
			noSkills: true,
			noContextFiles: true,
			noPromptTemplates: true,
			noThemes: true,
			systemPrompt:
				"你是浏览器助手。只能通过 browser 操作指定的本地测试页和它打开的结果页。使用页面控件完成操作，不执行脚本、不使用 CDP、不操作文件或截图。只给出用户要求的答案。",
			extensionFactories: [
				browser,
				(pi) => {
					pi.on("tool_call", async (event, ctx) => {
						if (++attempts > MAX_CALLS || log.errors.length)
							return {
								block: true,
								reason: "budget exceeded",
								terminate: true,
							};
						const reason = denial(event.toolName, event.input, site.url, tools);
						if (reason) return { block: true, reason };
						// Don't expose a tab manually moved into the temporary window.
						const { tabs } = (await bridge.send(
							"tab.list",
							{ sessionKey: ctx.sessionManager.getSessionId() },
							{ timeoutMs: 4000 },
						)) as { tabs: { url: string }[] };
						if (
							tabs.some(
								(t) =>
									t.url !== site.url &&
									!(task === "newtab" && t.url === `${site.url}report`),
							)
						) {
							log.errors.push("Unexpected tab in the test window");
							return {
								block: true,
								reason: "Test window changed",
								terminate: true,
							};
						}
					});
				},
			],
		});
		await resourceLoader.reload();
		const { session } = await createAgentSession({
			cwd,
			agentDir: cwd,
			modelRuntime,
			model,
			resourceLoader,
			settingsManager,
			sessionManager: SessionManager.inMemory(cwd),
			noTools: "builtin",
			thinkingLevel: "off",
		});
		try {
			await session.bindExtensions({
				onError: (e) => log.errors.push(e.error),
			});
			assert(
				session.extensionRunner.getCommand("chrome"),
				"Missing /chrome command",
			);
			assert.deepEqual(session.getActiveToolNames(), []);
			await session.prompt("/chrome on");
			assert.deepEqual(session.getActiveToolNames(), ["browser"]);
			assert.equal(session.messages.length, 0);
			session.subscribe((event) => {
				if (event.type !== "message_end") return;
				const m = event.message;
				if (m.role === "assistant") {
					log.turns++;
					log.tokens += m.usage.totalTokens;
					const calls = m.content.filter((c) => c.type === "toolCall");
					log.calls += calls.length;
					const text = m.content
						.filter((c) => c.type === "text")
						.map((c) => c.text)
						.join("")
						.trim();
					log.trace.push({
						turn: log.turns,
						model: m.model,
						provider: m.provider,
						stop: m.stopReason,
						usage: m.usage,
						text,
						calls: calls.map((c) => ({
							id: c.id,
							name: c.name,
							args: c.arguments,
						})),
					});
					if (m.model !== model?.id || m.provider !== model?.provider)
						log.errors.push("model mismatch");
					if (m.stopReason === "stop" && !calls.length) log.answer = text;
					else if (m.stopReason !== "toolUse")
						log.errors.push(m.errorMessage?.slice(0, 300) ?? m.stopReason);
					if (log.calls > MAX_CALLS || (log.turns >= MAX_TURNS && calls.length))
						log.errors.push("budget exceeded");
					if (log.errors.length) session.agent.abort();
				} else if (m.role === "toolResult") {
					log.trace.push({
						turn: log.turns,
						id: m.toolCallId,
						failed: m.isError,
						response: m.content
							.filter((b) => b.type === "text")
							.map((b) => b.text)
							.join("\n"),
						details: m.details,
					});
				}
			});
			const timer = setTimeout(() => {
				log.errors.push("task timeout");
				session.agent.abort();
			}, TASK_TIMEOUT_MS);
			try {
				await session.prompt(log.prompt);
			} finally {
				clearTimeout(timer);
			}
			await session.prompt("/chrome off");
			assert.deepEqual(session.getActiveToolNames(), []);
		} finally {
			try {
				await session.extensionRunner.emit({
					type: "session_shutdown",
					reason: "quit",
				});
			} finally {
				session.dispose();
			}
		}
	} catch (e) {
		log.errors.push(String(e).slice(0, 500));
	} finally {
		await site.close();
	}
	log.visits = site.visits;
	log.ms = Date.now() - start;
	log.passed =
		log.errors.length === 0 &&
		log.calls > 0 &&
		log.visits > 0 &&
		correct(log.answer, log.expected, log.events, log.expectedEvents);
	await writeFile(join(dir, `${task}.json`), JSON.stringify(log, null, 2), {
		flag: "wx",
	});
	const { passed, calls, turns, tokens, ms, errors } = log;
	console.log({ task, passed, calls, turns, tokens, ms, errors });
	return passed;
}

try {
	await bridge.start();
	await preflight();
	// Resolve model credentials before isolating the extension config and session.
	process.env.PI_CODING_AGENT_DIR = cwd;
	await mkdir(join(cwd, CONFIG_SUBPATH));
	await writeFile(
		join(cwd, CONFIG_SUBPATH, CONFIG_FILE_NAME),
		JSON.stringify({ bridge: { port } }),
	);
	for (const task of selected) if (!(await run(task))) process.exitCode = 1;
} finally {
	if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previous;
	await bridge.stop();
	await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
}
