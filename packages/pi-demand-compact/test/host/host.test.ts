import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type AgentSession,
	AgentSessionRuntime,
	createAgentSession,
	DefaultResourceLoader,
	type ExtensionFactory,
	type ExtensionUIContext,
	InteractiveMode,
	ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { expect, it, onTestFinished, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import { PrewarmController } from "../../src/prewarm/index.ts";

const KIND = "pi-demand-compact";
const BASE_URL = "https://fixture.invalid/v1";
const MODEL = "host-test";
const PREWARM_PROMPT = "Focus on host test results.";
const HANDOFF = [
	"goal: Reject empty paths",
	"constraints: Preserve defaults",
	"decisions: Distinguish empty from missing to avoid using the working directory",
	"progress: Added a failing test in config.test.ts",
	"next: Fix src/config.ts#parseDir and rerun the config test",
];

function stubModelEndpoint(prewarmGate?: Promise<void>) {
	const fetchModel = vi.fn<typeof fetch>(async (input, init) => {
		if (
			String(input) !== `${BASE_URL}/chat/completions` ||
			typeof init?.body !== "string"
		) {
			throw new Error(`Unexpected model request: ${String(input)}`);
		}
		const prewarm = init.body.includes(PREWARM_PROMPT);
		if (prewarm && prewarmGate !== undefined) await prewarmGate;
		const content = prewarm
			? ["p001 History", "## Working state", ...HANDOFF].join("\n")
			: "History".padEnd(400, "x");
		const chunk = {
			id: "chatcmpl-test",
			object: "chat.completion.chunk",
			model: MODEL,
			choices: [
				{
					index: 0,
					delta: { role: "assistant", content },
					finish_reason: "stop",
				},
			],
			usage: {
				prompt_tokens: prewarm ? 10 : 0,
				completion_tokens: prewarm ? 5 : 0,
				total_tokens: prewarm ? 15 : 0,
			},
		};
		return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
			headers: { "content-type": "text/event-stream" },
		});
	});
	vi.stubGlobal("fetch", fetchModel);
	return fetchModel;
}

function testTerminal() {
	let receive: ((data: string) => void) | undefined;
	const terminal = {
		start(onInput: (data: string) => void) {
			receive = onInput;
		},
		stop() {
			receive = undefined;
		},
		async drainInput() {},
		write() {},
		columns: 160,
		rows: 30,
		kittyProtocolActive: false,
		moveBy() {},
		hideCursor() {},
		showCursor() {},
		clearLine() {},
		clearFromCursor() {},
		clearScreen() {},
		setTitle() {},
		setProgress() {},
		setProgramStatus() {},
	};
	return {
		terminal,
		type(data: string) {
			if (receive === undefined) throw new Error("Terminal is not running");
			receive(data);
		},
	};
}

async function startSession(
	watermark: number,
	options: {
		prewarmGate?: Promise<void>;
		hotZone?: number;
		terminal?: ReturnType<typeof testTerminal>;
		beforeRam?: ExtensionFactory;
	} = {},
) {
	const cwd = await mkdtemp(join(tmpdir(), "pi-demand-compact-host-"));
	const pagesDir = join(cwd, "pages");
	let session: AgentSession | undefined;
	let interactive: InteractiveMode | undefined;
	const dispose = () => {
		interactive?.stop();
		session?.dispose();
		session = undefined;
	};
	onTestFinished(async () => {
		dispose();
		vi.unstubAllGlobals();
		vi.unstubAllEnvs();
		await rm(cwd, { recursive: true, force: true });
	});
	const configPath = join(cwd, "config.json");
	await writeFile(
		configPath,
		JSON.stringify({
			watermark: { tokens: watermark, reserveTokens: 0 },
			hotZone: { tokens: options.hotZone ?? 150 },
			pages: { dir: pagesDir, retentionDays: 0 },
			prewarm: { waitMs: 5_000 },
			prompt: { prewarm: PREWARM_PROMPT },
			log: { level: "silent" },
		}),
	);
	const fetchModel = stubModelEndpoint(options.prewarmGate);
	const start = vi.spyOn(PrewarmController.prototype, "start");
	onTestFinished(() => start.mockRestore());
	const notify = vi.fn<ExtensionUIContext["notify"]>();
	const status = vi.fn<ExtensionUIContext["setStatus"]>();
	const observeTuiProgress: ExtensionFactory = (pi) => {
		pi.on("session_start", (_event, ctx) => {
			ctx.ui.notify = notify.mockImplementation(ctx.ui.notify);
			ctx.ui.setStatus = status.mockImplementation(ctx.ui.setStatus);
		});
	};
	const modelRuntime = await ModelRuntime.create({
		authPath: join(cwd, "auth.json"),
		modelsPath: null,
		refreshOnCreate: false,
	});
	modelRuntime.registerProvider(MODEL, {
		api: "openai-completions",
		baseUrl: BASE_URL,
		apiKey: "test-key",
		models: [
			{
				id: MODEL,
				name: MODEL,
				contextWindow: 8_000,
				maxTokens: 1_000,
				input: ["text"],
				reasoning: false,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			},
		],
	});
	const model = modelRuntime.getModel(MODEL, MODEL);
	if (!model) throw new Error("Missing fixture model");
	const settingsManager = SettingsManager.inMemory({
		compaction: { enabled: false, keepRecentTokens: 250 },
		cacheWarming: "off",
	});
	const resourceLoader = new DefaultResourceLoader({
		cwd,
		agentDir: cwd,
		settingsManager,
		extensionFactories: [
			...(options.terminal === undefined ? [] : [observeTuiProgress]),
			...(options.beforeRam === undefined ? [] : [options.beforeRam]),
			createWiring({ configPath }),
		],
		noExtensions: true,
		noSkills: true,
		noContextFiles: true,
		systemPrompt: "Reply to the user.",
	});
	await resourceLoader.reload();
	const manager = SessionManager.inMemory(cwd);
	({ session } = await createAgentSession({
		cwd,
		agentDir: cwd,
		model,
		modelRuntime,
		settingsManager,
		resourceLoader,
		sessionManager: manager,
		noTools: "all",
	}));
	const ui: Pick<ExtensionUIContext, "setStatus" | "notify"> = {
		setStatus: status,
		notify,
	};
	if (options.terminal === undefined) {
		await session.bindExtensions({ uiContext: ui as ExtensionUIContext });
	} else {
		vi.stubEnv("PI_CODING_AGENT_DIR", cwd);
		vi.stubEnv("PI_OFFLINE", "1");
		const runtime = new AgentSessionRuntime(
			session,
			{
				cwd,
				agentDir: cwd,
				modelRuntime,
				settingsManager,
				resourceLoader,
				diagnostics: [],
			},
			async () => {
				throw new Error("Unexpected session replacement");
			},
		);
		interactive = new InteractiveMode(runtime, {
			terminal: options.terminal.terminal,
			tuiMode: "regular",
		});
		await interactive.init();
	}
	const waitForPrewarm = async () => {
		expect(await start.mock.results.at(-1)?.value).toMatchObject({
			kind: "ready",
		});
	};
	return {
		session,
		dispose,
		manager,
		pagesDir,
		fetchModel,
		notify,
		status,
		waitForPrewarm,
		start,
	};
}

async function fillHistory(session: AgentSession, turns = "abc") {
	for (const turn of turns) {
		await session.prompt(turn.repeat(400));
	}
}

function compactions(fixture: { manager: SessionManager }) {
	return fixture.manager
		.getEntries()
		.filter((entry) => entry.type === "compaction");
}

it("does not notify a disposed SDK session when background prewarm finishes", async () => {
	let release = (): void => undefined;
	const prewarmGate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const { session, dispose, notify, waitForPrewarm, pagesDir, start } =
		await startSession(700, { prewarmGate });

	try {
		await fillHistory(session);
		await vi.waitFor(() => expect(start).toHaveBeenCalled());
		dispose();
	} finally {
		release();
	}
	await waitForPrewarm();
	expect(notify).not.toHaveBeenCalled();
	expect(existsSync(pagesDir)).toBe(false);
});

it("only appends to the main request while prewarm is still in flight below the watermark", async () => {
	let release = (): void => undefined;
	const prewarmGate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const { session, manager, fetchModel, waitForPrewarm } = await startSession(
		1000,
		{
			hotZone: 450,
			prewarmGate,
		},
	);
	const bodies = () =>
		fetchModel.mock.calls.map(([, init]) => String(init?.body));
	try {
		await fillHistory(session);
		await vi.waitFor(() =>
			expect(bodies().some((body) => body.includes(PREWARM_PROMPT))).toBe(true),
		);
		await session.prompt("What should we verify before the upgrade?");
		const main = bodies().filter((body) => !body.includes(PREWARM_PROMPT));
		expect(main).toHaveLength(4);
		const before = JSON.parse(main[2] ?? "");
		const after = JSON.parse(main[3] ?? "");
		expect(after.messages.slice(0, before.messages.length)).toEqual(
			before.messages,
		);
		expect(after.tools).toEqual(before.tools);
		expect(after.messages).toHaveLength(before.messages.length + 2);
		expect(compactions({ manager })).toHaveLength(0);
	} finally {
		release();
		await waitForPrewarm();
	}
});

it("compacts automatically with cold pages plus directory while keeping later turns", async () => {
	const { session, manager, pagesDir, fetchModel, waitForPrewarm, status } =
		await startSession(800, { hotZone: 250 });
	await fillHistory(session, "abc");
	await vi.waitFor(() =>
		expect(
			fetchModel.mock.calls.filter(([, init]) =>
				String(init?.body).includes(PREWARM_PROMPT),
			),
		).toHaveLength(1),
	);
	await waitForPrewarm();
	// At this point only the background request has run. Keep room for the
	// system prompt, working state, archive paths and the fourth turn.
	expect(compactions({ manager })).toHaveLength(0);
	expect(session.getContextUsage()?.tokens).toBeLessThan(800);
	await session.prompt("d".repeat(400));
	await vi.waitFor(() => expect(compactions({ manager })).toHaveLength(1));

	const entry = compactions({ manager })[0];
	expect(entry?.details).toMatchObject({ kind: KIND });
	expect(entry?.summary).toContain(".md` History");
	expect(entry?.usage).toMatchObject({ totalTokens: 15 });
	expect(
		fetchModel.mock.calls.filter(([, init]) =>
			String(init?.body).includes(PREWARM_PROMPT),
		),
	).toHaveLength(1);
	expect(existsSync(pagesDir)).toBe(true);
	expect(status).not.toHaveBeenCalled();
	const retained = JSON.stringify(session.messages);
	expect(retained.match(/Historyx{390}/g) ?? []).toHaveLength(1);
	expect(retained).toContain("a".repeat(400));
	expect(retained).toContain("d".repeat(400));
	expect(retained).toContain("## Pages");
});

it("skips compaction without retrying requests when the watermark cannot cover fixed context", async () => {
	const { session, manager, pagesDir, fetchModel } = await startSession(1, {
		hotZone: 150,
	});
	await fillHistory(session, "abc");
	expect(
		fetchModel.mock.calls.filter(([, init]) =>
			String(init?.body).includes(PREWARM_PROMPT),
		),
	).toHaveLength(0);
	expect(compactions({ manager })).toHaveLength(0);
	expect(existsSync(pagesDir)).toBe(false);
});

it("does not let manual compaction fall through to a native model call below the trigger", async () => {
	const { session, manager, fetchModel } = await startSession(2_000, {
		terminal: testTerminal(),
	});
	await fillHistory(session, "ab");
	const count = fetchModel.mock.calls.length;
	await expect(session.compact()).rejects.toThrow("Compaction cancelled");
	expect(fetchModel).toHaveBeenCalledTimes(count);
	expect(compactions({ manager })).toHaveLength(0);
});

it("closes auto on Esc while waiting, writes nothing, and prevents a second request from manual compaction", async () => {
	let release = (): void => undefined;
	const prewarmGate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const terminal = testTerminal();
	const fixture = await startSession(600, {
		hotZone: 150,
		prewarmGate,
		terminal,
	});
	const { session, manager, pagesDir, notify, status, fetchModel } = fixture;
	await fillHistory(session, "ab");
	const prompt = session.prompt("c".repeat(400));
	try {
		await vi.waitFor(() => {
			expect(notify).toHaveBeenCalledWith(
				"Compact · Waiting for compaction… · Esc to cancel",
				"info",
			);
			expect(status).not.toHaveBeenCalled();
		});
		terminal.type("\x1b");
		const settled = await Promise.race([
			prompt.then(() => true),
			new Promise<boolean>((resolve) =>
				setTimeout(() => resolve(false), 2_000),
			),
		]);
		expect(settled).toBe(true);
		expect(notify).toHaveBeenCalledWith(
			"Compact · auto compaction disabled for this session (cancelled with Esc)",
			"warning",
		);
		expect(existsSync(pagesDir)).toBe(false);
		expect(compactions(fixture)).toHaveLength(0);
		release();

		const requests = fetchModel.mock.calls.length;
		await expect(session.compact()).rejects.toThrow("Compaction cancelled");
		expect(fetchModel).toHaveBeenCalledTimes(requests);
		expect(compactions({ manager })).toHaveLength(0);
	} finally {
		release();
		await prompt;
	}
});
