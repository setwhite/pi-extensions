import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type ExtensionAPI,
	type ExtensionContext,
	SessionManager,
	type TurnEndEventResult,
} from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { createWiring } from "../../src/index.ts";
import type { PrewarmStream } from "../../src/prewarm/index.ts";

const USAGE = {
	input: 10,
	output: 5,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 15,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

type Captured = {
	context: { messages: unknown[]; [key: string]: unknown };
	options: {
		sessionId?: string;
		cacheRetention?: string;
		disableContinuation?: boolean;
		hasSignal?: boolean;
	};
};

const temps: string[] = [];
const servers: Server[] = [];

/** https://fetch.spec.whatwg.org/#block-bad-port：抽到就关掉重抽。 */
const BAD_PORTS = new Set([
	1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79,
	87, 95, 101, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139,
	143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540,
	548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049,
	3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679,
	6697, 10_080,
]);

async function listenFetchable(server: Server): Promise<number> {
	for (let attempt = 0; attempt < 10; attempt += 1) {
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();
		const port =
			typeof address === "object" && address !== null ? address.port : 0;
		if (!BAD_PORTS.has(port)) return port;
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
	throw new Error("连续抽到 fetch 拒发的端口");
}

afterEach(async () => {
	for (const server of servers.splice(0)) {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
	for (const directory of temps.splice(0)) {
		await rm(directory, { recursive: true, force: true });
	}
});

async function temporaryDir(): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "pi-demand-compact-fetch-"));
	temps.push(directory);
	return directory;
}

async function bodyOf(request: IncomingMessage): Promise<Captured> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(Buffer.from(chunk));
	return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Captured;
}

function fetchStream(url: string): PrewarmStream {
	return ((
		_model: unknown,
		context: Captured["context"],
		options: {
			sessionId?: string;
			cacheRetention?: string;
			disableContinuation?: boolean;
			signal?: AbortSignal;
		},
	) => ({
		result: async () => {
			const response = await fetch(url, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					context,
					options: {
						sessionId: options.sessionId,
						cacheRetention: options.cacheRetention,
						disableContinuation: options.disableContinuation,
						hasSignal: options.signal !== undefined,
					},
				}),
			});
			return (await response.json()) as never;
		},
	})) as unknown as PrewarmStream;
}

describe("prewarm request over fetch", () => {
	it("sends only messages plus one user, same session and no cache opt-out", async () => {
		const captured: Captured[] = [];
		const server = createServer(async (request, response) => {
			const body = await bodyOf(request);
			captured.push(body);
			response.setHeader("content-type", "application/json");
			response.end(
				JSON.stringify({
					role: "assistant",
					content: [
						{
							type: "text",
							text: "p001 uuuu\n## Working state\ngoal: 确认页文件可回读",
						},
					],
					api: "anthropic-messages",
					provider: "fake",
					model: "model",
					usage: USAGE,
					stopReason: "stop",
					timestamp: 1,
				}),
			);
		});
		servers.push(server);
		const port = await listenFetchable(server);
		const url = `http://127.0.0.1:${port}/`;

		const directory = await temporaryDir();
		const configPath = join(directory, "config.json");
		await writeFile(
			configPath,
			JSON.stringify({
				watermark: { tokens: 1_000, reserveTokens: 0 },
				hotZone: { tokens: 800 },
				pages: { dir: join(directory, "pages"), retentionDays: 0 },
				prewarm: { waitMs: 5_000 },
				log: { level: "silent" },
			}),
			"utf8",
		);
		const manager = SessionManager.create("/work", join(directory, "sessions"));
		const llm = [{ role: "user", content: "主会话", timestamp: 1 }];
		const entries = [
			{ role: "user", content: "u".repeat(400) },
			{
				role: "assistant",
				content: [{ type: "text", text: "x".repeat(400) }],
				api: "anthropic-messages",
				provider: "fake",
				model: "model",
				usage: USAGE,
				stopReason: "stop",
				timestamp: 1,
			},
			{ role: "user", content: "u".repeat(400) },
			{
				role: "assistant",
				content: [{ type: "text", text: "x".repeat(400) }],
				api: "anthropic-messages",
				provider: "fake",
				model: "model",
				usage: USAGE,
				stopReason: "stop",
				timestamp: 1,
			},
			{ role: "user", content: "u".repeat(400) },
			{
				role: "assistant",
				content: [{ type: "text", text: "x".repeat(400) }],
				api: "anthropic-messages",
				provider: "fake",
				model: "model",
				usage: USAGE,
				stopReason: "stop",
				timestamp: 1,
			},
		] as const;
		for (const entry of entries) {
			manager.appendMessage(entry as never);
		}

		const handlers = new Map<
			string,
			((event: never, ctx: ExtensionContext) => unknown)[]
		>();
		const api = {
			on(
				event: string,
				handler: (event: never, ctx: ExtensionContext) => unknown,
			) {
				handlers.set(event, [...(handlers.get(event) ?? []), handler]);
				return () => undefined;
			},
			appendUsage() {},
		} as unknown as ExtensionAPI;
		const ctx = {
			mode: "tui",
			hasUI: false,
			cwd: "/work",
			ui: { notify() {} },
			sessionManager: manager,
			model: { contextWindow: 2_000 },
			modelRegistry: { streamSimple: fetchStream(url) },
			getContextUsage: () => ({
				tokens: 1_000,
				contextWindow: 2_000,
				percent: 75,
			}),
		} as unknown as ExtensionContext;
		const host = {
			async fire(event: string, payload: Record<string, unknown> = {}) {
				const results: unknown[] = [];
				for (const handler of handlers.get(event) ?? []) {
					results.push(
						await handler({ type: event, ...payload } as never, ctx),
					);
				}
				return results;
			},
		};

		createWiring({ configPath })(api);
		const [result] = (await host.fire("turn_end", {
			entries: [],
			context: { llmMessages: llm },
			message: { role: "assistant" },
			outcome: "completed",
		})) as [TurnEndEventResult];

		expect(captured).toHaveLength(1);
		const body = captured[0];
		if (body === undefined) throw new Error("missing request");
		expect(Object.keys(body.context)).toEqual(["messages"]);
		expect(body.context.messages.slice(0, -1)).toEqual(llm);
		expect(body.context.messages).toHaveLength(2);
		expect(body.context.messages.at(-1)).toMatchObject({ role: "user" });
		expect(body.options.sessionId).toBe(manager.getSessionId());
		expect(body.options.cacheRetention).toBeUndefined();
		expect(body.options.disableContinuation).toBe(true);
		expect(body.options.hasSignal).toBe(true);

		const compaction = result?.entries?.find(
			(entry) => entry.type === "compaction",
		);
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		expect(compaction.summary).toContain("goal: 确认页文件可回读");
		const pagePath = /^- `([^`]+)` uuuu/m.exec(compaction.summary ?? "")?.[1];
		expect(pagePath).toBeDefined();
		expect(await readFile(pagePath ?? "", "utf8")).toContain("## t1  user");
	});
});
