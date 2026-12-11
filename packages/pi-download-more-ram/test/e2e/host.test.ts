import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type AgentSession,
	createAgentSession,
	DefaultResourceLoader,
	type ExtensionUIContext,
	ModelRuntime,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { expect, it, onTestFinished, vi } from "vitest";
import { createWiring } from "../../src/index.ts";

const KIND = "pi-download-more-ram";
const BASE_URL = "https://fixture.invalid/v1";
const MODEL = "host-test";
const MANUAL_WATERMARK = 700;

function stubModelEndpoint() {
	const fetchModel = vi.fn<typeof fetch>(async (input, init) => {
		if (
			String(input) !== `${BASE_URL}/chat/completions` ||
			typeof init?.body !== "string"
		) {
			throw new Error(`Unexpected model request: ${String(input)}`);
		}
		const prewarm = init.body.includes("Output groups only:");
		const content = prewarm
			? "p001 History\n> Prior turns -> p001"
			: "x".repeat(400);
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

async function startSession(watermark: number) {
	const cwd = await mkdtemp(join(tmpdir(), "pi-download-ram-host-"));
	let session: AgentSession | undefined;
	onTestFinished(async () => {
		session?.dispose();
		vi.unstubAllGlobals();
		await rm(cwd, { recursive: true, force: true });
	});
	const configPath = join(cwd, "config.json");
	await writeFile(
		configPath,
		JSON.stringify({
			watermark: { tokens: watermark, reserveTokens: 0 },
			hotZone: { tokens: 150 },
			pages: { dir: join(cwd, "pages"), retentionDays: 0 },
			prewarm: { waitMs: 5_000, retries: 0 },
		}),
	);
	const fetchModel = stubModelEndpoint();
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
		extensionFactories: [createWiring({ configPath })],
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
	const status = vi.fn<ExtensionUIContext["setStatus"]>();
	// Observe the real extension status to await background prewarm without a sleep.
	const ui: Pick<ExtensionUIContext, "setStatus" | "notify"> = {
		setStatus: status,
		notify() {},
	};
	await session.bindExtensions({ uiContext: ui as ExtensionUIContext });
	const waitForPrewarm = () =>
		vi.waitFor(
			() => {
				expect(status).toHaveBeenCalledWith(KIND, expect.any(String));
				expect(status).toHaveBeenLastCalledWith(KIND, undefined);
			},
			{ timeout: 5_000 },
		);
	return { session, manager, fetchModel, waitForPrewarm };
}

async function fillHistory(session: AgentSession) {
	for (const turn of ["a", "b", "c"]) {
		await session.prompt(turn.repeat(400));
	}
}

it("commits a ready manual compaction below the watermark without a model request", async () => {
	const { session, manager, fetchModel, waitForPrewarm } =
		await startSession(MANUAL_WATERMARK);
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
			summary: expect.stringContaining("- History"),
		}),
	]);
	expect(fetchModel).toHaveBeenCalledTimes(requests);
});

it.each(["turn settlement", "manual"])(
	"counts prewarm usage once after %s compaction",
	async (mode) => {
		const manual = mode === "manual";
		const { session, manager, waitForPrewarm } = await startSession(
			manual ? MANUAL_WATERMARK : 600,
		);
		await fillHistory(session);
		if (manual) {
			await waitForPrewarm();
			await session.compact();
		}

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
