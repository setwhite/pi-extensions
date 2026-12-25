// Manual only. This runner uses the existing Vivaldi bridge and real model quota.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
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

const { values: options, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		// Model latency dominates, so tasks overlap even though the bridge
		// delivers one browser command at a time.
		jobs: { type: "string", default: "4" },
		repeat: { type: "string", default: "1" },
	},
});
for (const arg of positionals)
	assert(
		tasks.some((t) => t === arg),
		`available tasks: ${tasks.join(", ")}`,
	);
const jobs = Number(options.jobs);
const repeat = Number(options.repeat);
assert(
	[jobs, repeat].every((n) => Number.isInteger(n) && n > 0),
	"--jobs and --repeat take positive integers",
);
const selected = tasks.filter(
	(t) => !positionals.length || positionals.includes(t),
);
const queue = Array.from({ length: repeat }, (_, round) =>
	selected.map((task) => ({ task, round: round + 1 })),
).flat();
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

async function run(task: Task, round: number) {
	const site = await startSite(task);
	const { goal, must, mustNot, events: expectedEvents } = site.scenario;
	const log = {
		task,
		round,
		model: `${model?.provider}/${model?.id}`,
		extension: HOST_VERSION,
		prompt: `打开 ${site.url} 。${goal}`,
		must: must.map(String),
		mustNot: mustNot?.map(String),
		expectedEvents,
		events: site.events,
		visits: 0,
		turns: 0,
		calls: 0,
		tokens: 0,
		/** Characters returned by the tool, the part this package controls. */
		chars: 0,
		failed: 0,
		ms: 0,
		answer: "",
		errors: [] as string[],
		trace: [] as unknown[],
		passed: false,
	};
	const start = Date.now();
	try {
		const { tools } = loadConfig(cwd);
		let attempts = 0;
		const settingsManager = SettingsManager.inMemory({
			cacheWarming: "off",
			// Parallel tasks can hit the provider's rate limit. That is not a result.
			retry: { enabled: false, provider: { maxRetries: 5 } },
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
				"你是浏览器助手，用 browser 完成用户的任务。只访问给定站点，不截图，不用 CDP。完成后简短回答。",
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
									t.url &&
									!/^about:/.test(t.url) &&
									!t.url.startsWith(site.url),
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
						at: Date.now() - start,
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
					if (m.isError) log.failed++;
					for (const block of m.content)
						if (block.type === "text") log.chars += block.text.length;
					log.trace.push({
						turn: log.turns,
						at: Date.now() - start,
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
		correct(log.answer, log.events, site.scenario);
	await writeFile(
		join(dir, `${task}-${round}.json`),
		JSON.stringify(log, null, 2),
		{ flag: "wx" },
	);
	const { passed, turns, tokens, chars, failed, ms, errors } = log;
	const result = { task, round, passed, turns, tokens, chars, failed, ms };
	console.log(JSON.stringify({ ...result, errors }));
	return result;
}

type Result = Awaited<ReturnType<typeof run>>;
function summarize(results: Result[]) {
	const mean = (rows: Result[], key: "turns" | "tokens" | "chars" | "ms") =>
		Math.round((rows.reduce((sum, r) => sum + r[key], 0) / rows.length) * 10) /
		10;
	const row = (rows: Result[]) => ({
		passed: `${rows.filter((r) => r.passed).length}/${rows.length}`,
		turns: mean(rows, "turns"),
		tokens: mean(rows, "tokens"),
		chars: mean(rows, "chars"),
		failed: rows.reduce((sum, r) => sum + r.failed, 0),
		ms: mean(rows, "ms"),
	});
	return Object.fromEntries([
		...selected.map((task) => [
			task,
			row(results.filter((r) => r.task === task)),
		]),
		["all", row(results)],
	]);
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
	const started = Date.now();
	const results: Result[] = [];
	await Promise.all(
		Array.from({ length: Math.min(jobs, queue.length) }, async () => {
			for (let item = queue.shift(); item; item = queue.shift())
				results.push(await run(item.task, item.round));
		}),
	);
	const summary = summarize(results);
	console.table(summary);
	console.log(`${Math.round((Date.now() - started) / 1000)}s, reports: ${dir}`);
	await writeFile(join(dir, "summary.json"), JSON.stringify(summary, null, 2));
	if (results.some((r) => !r.passed)) process.exitCode = 1;
} finally {
	if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
	else process.env.PI_CODING_AGENT_DIR = previous;
	await bridge.stop();
	await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
}
