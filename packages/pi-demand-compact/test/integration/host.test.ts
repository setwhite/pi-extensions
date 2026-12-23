import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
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
const MANUAL_WATERMARK = 700;
const PREWARM_PROMPT = "Focus on host test results.";
const HANDOFF = [
	"goal: Reject empty paths",
	"constraints: Preserve defaults",
	"decisions: Distinguish empty from missing to avoid using the working directory",
	"progress: Added a failing test in config.test.ts",
	"next: Fix src/config.ts#parseDir and rerun the config test",
];

function stubModelEndpoint(prewarmGate?: Promise<void>, rateLimited = false) {
	const fetchModel = vi.fn<typeof fetch>(async (input, init) => {
		if (
			String(input) !== `${BASE_URL}/chat/completions` ||
			typeof init?.body !== "string"
		) {
			throw new Error(`Unexpected model request: ${String(input)}`);
		}
		const prewarm = init.body.includes(PREWARM_PROMPT);
		if (prewarm && prewarmGate !== undefined) await prewarmGate;
		if (prewarm && rateLimited) {
			return Response.json(
				{ error: { message: "Rate limited" } },
				{ status: 429, headers: { "retry-after-ms": "1" } },
			);
		}
		const content = prewarm
			? ["p001 History", ...HANDOFF].join("\n")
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
		logLevel?: "debug";
		hotZone?: number;
		leadTokens?: number;
		rateLimited?: boolean;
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
			prewarm: { waitMs: 5_000, leadTokens: options.leadTokens },
			prompt: { prewarm: PREWARM_PROMPT },
			log: { level: options.logLevel },
		}),
	);
	const fetchModel = stubModelEndpoint(
		options.prewarmGate,
		options.rateLimited,
	);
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
			// Pi 1.9.1's fullscreen first-run animation intercepts input.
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
	};
}

async function fillHistory(session: AgentSession, turns = "abc") {
	for (const turn of turns) {
		await session.prompt(turn.repeat(400));
	}
}

function compactionEffects({
	session,
	manager,
	pagesDir,
}: Awaited<ReturnType<typeof startSession>>) {
	return {
		pagesPresent: existsSync(pagesDir),
		entries: manager
			.getEntries()
			.flatMap((entry) =>
				entry.type === "context_edit" ||
				entry.type === "compaction" ||
				entry.type === "usage"
					? [entry.type]
					: [],
			),
		tokens: session.getSessionStats().tokens.total,
	};
}

it("does not notify a disposed SDK session when background prewarm finishes", async () => {
	let release = (): void => undefined;
	const prewarmGate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const { session, dispose, notify, fetchModel, waitForPrewarm, pagesDir } =
		await startSession(MANUAL_WATERMARK, { prewarmGate, logLevel: "debug" });

	try {
		await fillHistory(session);
		await vi.waitFor(() => expect(fetchModel).toHaveBeenCalledTimes(4));
		dispose();
	} finally {
		release();
	}
	await waitForPrewarm();
	expect(notify).not.toHaveBeenCalled();
	expect(existsSync(pagesDir)).toBe(false);
});

// At this small watermark the extra turn crosses it again only when the early
// prewarm retained two turns instead of one. Check both sides of that boundary.
it.each([
	{ leadTokens: 80, cycles: 1 },
	{ leadTokens: undefined, cycles: 2 },
])(
	"commits before the next turn and keeps other drafts ($cycles watermark crossings)",
	async ({ leadTokens, cycles }) => {
		let turns = 0;
		let ends = 0;
		let compactedBeforeNextTurn = false;
		const { session, manager, fetchModel } = await startSession(600, {
			leadTokens,
			beforeRam: (pi) => {
				pi.on("turn_end", () => {
					if (++turns !== 3) return;
					return {
						entries: [
							{
								type: "custom_message" as const,
								customType: "test-followup",
								content: "Continue.",
								display: false,
							},
						],
						continue: true,
					};
				});
				pi.on("turn_start", (_event, ctx) => {
					if (turns === 3 && ends === 2)
						compactedBeforeNextTurn =
							ctx.sessionManager.getLeafEntry()?.type === "compaction";
				});
				pi.on("agent_end", () => {
					ends += 1;
				});
			},
		});
		await fillHistory(session);
		expect(compactedBeforeNextTurn).toBe(true);
		expect(turns).toBe(4);
		expect(ends).toBe(3);
		const compactions = manager
			.getEntries()
			.filter((entry) => entry.type === "compaction");
		expect(compactions).toHaveLength(cycles);
		for (const entry of compactions)
			expect(entry.tokensBefore).toBeGreaterThanOrEqual(600);
		expect(
			fetchModel.mock.calls.filter(([, init]) =>
				String(init?.body).includes(PREWARM_PROMPT),
			),
		).toHaveLength(cycles);
		expect(manager.getEntries()).toContainEqual(
			expect.objectContaining({ customType: "test-followup" }),
		);
	},
);

it("stops on Esc during turn_end and suggests /compact without writing", async () => {
	let release = (): void => undefined;
	const prewarmGate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const terminal = testTerminal();
	let settlements = 0;
	let aborted = false;
	const fixture = await startSession(600, {
		prewarmGate,
		terminal,
		beforeRam: (pi) => {
			pi.on("agent_before_settle", () => {
				settlements += 1;
			});
			pi.on("agent_settled", (event) => {
				aborted = event.aborted;
			});
		},
	});
	const { session, fetchModel, notify, status } = fixture;
	await fillHistory(session, "ab");
	const prompt = fillHistory(session, "c");

	try {
		await vi.waitFor(() => {
			expect(notify).toHaveBeenCalledWith(
				"Compact · Waiting for archive… · Esc to stop",
				"info",
			);
			expect(status).not.toHaveBeenCalled();
			expect(fetchModel).toHaveBeenCalledTimes(4);
		});
		const settlementsWhenWaiting = settlements;
		terminal.type("\x1b");
		const settledBeforeReply = await Promise.race([
			prompt.then(() => true),
			delay(2_000, false, { ref: false }),
		]);
		release();
		await Promise.all([prompt, fetchModel.mock.results.at(-1)?.value]);
		expect(notify).toHaveBeenCalledWith(
			expect.stringContaining("/compact"),
			"info",
		);

		expect({
			settlementsWhenWaiting,
			aborted,
			settledBeforeReply,
			...compactionEffects(fixture),
		}).toEqual({
			settlementsWhenWaiting: 2,
			aborted: true,
			settledBeforeReply: true,
			pagesPresent: false,
			entries: [],
			tokens: 0,
		});

		// The suggested /compact must not resubmit the cancelled prewarm.
		await session.compact();
		expect(fetchModel).toHaveBeenCalledTimes(4);
		expect(fixture.manager.getLeafEntry()).toMatchObject({
			type: "compaction",
			details: { kind: KIND },
		});
	} finally {
		release();
		await prompt;
	}
});

it.each([
	{ key: "Esc", input: "\x1b[27;1:1u", skip: true },
	{ key: "Enter", input: "\r", skip: false },
])(
	"keeps the turn_end compaction when $key closes a later settle dialog",
	async ({ input, skip }) => {
		let release = (): void => undefined;
		const prewarmGate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const terminal = testTerminal();
		const dialog = "Finish the user turn?";
		let dialogOpen = false;
		let settlements = 0;
		let answer: string | undefined;
		let aborted: boolean | undefined;
		const fixture = await startSession(600, {
			hotZone: 450,
			prewarmGate,
			terminal,
			beforeRam: (pi) => {
				pi.on("agent_before_settle", async (_event, ctx) => {
					if (++settlements === 3) {
						answer = await ctx.ui.select(dialog, ["Finish"], {
							timeout: 5_000,
						});
					}
				});
				pi.on("ui_prompt_start", (event) => {
					if (event.title === dialog) dialogOpen = true;
				});
				pi.on("agent_settled", (event) => {
					aborted = event.aborted;
				});
			},
		});
		const { session, notify, status, fetchModel, waitForPrewarm } = fixture;

		try {
			await fillHistory(session, "ab");
			await vi.waitFor(() => {
				expect(fetchModel).toHaveBeenCalledTimes(3);
				expect(notify).toHaveBeenCalledWith(
					"Compact · Preparing 1 page…",
					"info",
				);
			});
		} finally {
			release();
		}
		await waitForPrewarm();
		terminal.type("\x1b");

		const prompt = fillHistory(session, "c");
		try {
			await vi.waitFor(() => expect(dialogOpen).toBe(true));
			expect(compactionEffects(fixture)).toEqual({
				pagesPresent: true,
				entries: ["compaction"],
				tokens: 15,
			});
			// A Kitty Escape release is not a key press and must not skip compaction.
			terminal.type("\x1b[27;1:3u");
			terminal.type(input);
		} finally {
			await prompt;
		}

		expect(answer).toBe(skip ? undefined : "Finish");
		expect(aborted).toBe(false);
		expect(compactionEffects(fixture)).toEqual({
			pagesPresent: true,
			entries: ["compaction"],
			tokens: 15,
		});
		expect(status).not.toHaveBeenCalled();
		expect(
			notify.mock.calls.filter(([message]) =>
				message.startsWith("Compact · Compacted"),
			),
		).toEqual([["Compact · Compacted · 1 page total", "info"]]);
	},
);

it.each([450, 150])(
	"manual compaction keeps the in-flight cut with a %i-token hot zone",
	async (hotZone) => {
		let release = (): void => undefined;
		const prewarmGate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const { session, manager, fetchModel } = await startSession(
			MANUAL_WATERMARK,
			{
				hotZone,
				prewarmGate,
				beforeRam: (pi) => {
					pi.on("session_before_compact", () => {
						setImmediate(release);
					});
				},
			},
		);
		await fillHistory(session);
		const requests = fetchModel.mock.calls.length;

		await session.compact();

		expect(manager.getLeafEntry()).toMatchObject({
			type: "compaction",
			details: { kind: KIND },
		});
		expect(requests).toBe(4);
		expect(fetchModel).toHaveBeenCalledTimes(requests);
		const firstKept = manager
			.getEntries()
			.find(
				(entry) =>
					entry.type === "message" &&
					entry.message.role === "user" &&
					JSON.stringify(entry.message.content).includes("b".repeat(400)),
			);
		expect(firstKept).toBeDefined();
		expect(manager.getLeafEntry()).toMatchObject({
			firstKeptEntryId: firstKept?.id,
		});
	},
);

it.each([false, true])(
	"makes one prewarm HTTP request across five more turns (rate limited: %s)",
	async (rateLimited) => {
		const { session, manager, fetchModel } = await startSession(2_000, {
			hotZone: 150,
			rateLimited,
		});
		await fillHistory(session, "abcde");
		const requests = () =>
			fetchModel.mock.calls.filter(([, init]) =>
				String(init?.body).includes(PREWARM_PROMPT),
			);
		expect(requests()).toHaveLength(1);
		await fillHistory(session, "fghij");
		expect(requests()).toHaveLength(1);
		const compacted = manager
			.getEntries()
			.filter((entry) => entry.type === "compaction");
		expect(compacted).toHaveLength(1);
		expect(compacted[0]?.details).toMatchObject({ kind: KIND });
		if (rateLimited) expect(compacted[0]?.usage).toBeUndefined();
		const retained = JSON.stringify(session.messages);
		expect(retained).not.toContain("d".repeat(400));
		for (const turn of "efghij") expect(retained).toContain(turn.repeat(400));
	},
);

it("builds a missing directory once for manual compaction before the prewarm threshold", async () => {
	const { session, manager, fetchModel } = await startSession(2_000);
	await fillHistory(session);
	expect(fetchModel).toHaveBeenCalledTimes(3);

	await session.compact();

	expect(manager.getLeafEntry()).toMatchObject({
		type: "compaction",
		details: { kind: KIND },
		summary: expect.stringContaining(".md` History"),
	});
	expect(fetchModel).toHaveBeenCalledTimes(4);
	expect(session.getSessionStats().tokens.total).toBe(15);
});

it("sends the handoff before the directory on the next request without replaying cold messages", async () => {
	const { session, fetchModel } = await startSession(2_000);
	await fillHistory(session);
	await session.compact();
	await session.prompt("Continue.");

	// Three turns, one prewarm, and the continuation itself.
	expect(fetchModel).toHaveBeenCalledTimes(5);
	const body = fetchModel.mock.calls.at(-1)?.[1]?.body;
	if (typeof body !== "string") throw new Error("Missing continuation body");
	expect(body).toContain("Continue.");
	expect(body).not.toContain(PREWARM_PROMPT);
	expect(body).not.toContain("a".repeat(400));
	const [state, directory] = body.split("## Pages");
	expect(state).toContain("## Working state (start here");
	for (const fact of HANDOFF) expect(state).toContain(fact);
	expect(directory).toContain("Only if evidence is missing");
	expect(directory).toContain(".md` History");
});

it("commits a ready manual compaction below the watermark without a model request", async () => {
	const { session, manager, fetchModel, waitForPrewarm, notify, status } =
		await startSession(MANUAL_WATERMARK, { terminal: testTerminal() });
	await fillHistory(session);
	await waitForPrewarm();
	expect(session.getContextUsage()?.tokens).toBeLessThan(MANUAL_WATERMARK);
	const requests = fetchModel.mock.calls.length;

	await session.compact();

	expect(
		manager.getEntries().filter((entry) => entry.type === "compaction"),
	).toEqual([
		expect.objectContaining({
			details: expect.objectContaining({ kind: KIND }),
			summary: expect.stringContaining(".md` History"),
		}),
	]);
	expect(fetchModel).toHaveBeenCalledTimes(requests);
	expect(notify).toHaveBeenCalledWith(
		"Compact · Compacted · 1 page total",
		"info",
	);
	expect(status).not.toHaveBeenCalled();
});

it.each([
	{ manual: false, hotZone: 450 },
	{ manual: true, hotZone: 450 },
	{ manual: false, hotZone: 150 },
	{ manual: true, hotZone: 150 },
])(
	"freezes one prewarm and keeps all later messages (manual: $manual, hot zone: $hotZone)",
	async ({ manual, hotZone }) => {
		const { session, manager, waitForPrewarm, notify, status, fetchModel } =
			await startSession(manual ? MANUAL_WATERMARK : 600, { hotZone });
		await fillHistory(session);
		if (manual) {
			await waitForPrewarm();
			await session.compact();
		}

		expect(notify).not.toHaveBeenCalled();
		expect(status).not.toHaveBeenCalled();
		expect(
			fetchModel.mock.calls.filter(([, init]) =>
				String(init?.body).includes(PREWARM_PROMPT),
			),
		).toHaveLength(1);
		const compacted = manager
			.getEntries()
			.filter((entry) => entry.type === "compaction");
		expect(compacted).toHaveLength(1);
		const first = manager
			.getBranch()
			.findIndex(
				(entry) => entry.type === "message" && entry.message.role === "user",
			);
		expect(first).toBeGreaterThanOrEqual(0);
		expect(compacted[0]?.details).toMatchObject({
			kind: KIND,
			pages: [{ from: first + 1, to: first + 2 }],
		});
		const retained = JSON.stringify(session.messages);
		expect(retained).not.toContain("a".repeat(400));
		for (const turn of ["b", "c"]) expect(retained).toContain(turn.repeat(400));
		expect(session.getSessionStats().tokens).toMatchObject({
			input: 10,
			output: 5,
			total: 15,
		});
		expect(
			manager.getEntries().filter((entry) => entry.type === "usage"),
		).toEqual([]);
	},
);
