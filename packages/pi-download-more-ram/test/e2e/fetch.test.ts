import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type AgentBeforeSettleEventResult,
	type ExtensionAPI,
	type ExtensionContext,
	SessionManager,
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
	options: { sessionId?: string; cacheRetention?: string; hasSignal?: boolean };
};

const temps: string[] = [];
const servers: Server[] = [];

afterEach(async () => {
	for (const server of servers.splice(0)) {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
	for (const directory of temps.splice(0)) {
		await rm(directory, { recursive: true, force: true });
	}
});

async function temporaryDir(): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "pi-download-ram-fetch-"));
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
						{ type: "text", text: "p001-001 端到端\n> 页文件怎么写 -> p001" },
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
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();
		if (address === null || typeof address === "string") {
			throw new Error("missing port");
		}
		const url = `http://127.0.0.1:${address.port}/`;

		const directory = await temporaryDir();
		const configPath = join(directory, "config.json");
		await writeFile(
			configPath,
			JSON.stringify({
				watermark: { tokens: 1_000, reserveTokens: 0 },
				hotZone: { tokens: 800, maxToolResultTokens: 200 },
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
			ui: { notify() {}, setStatus() {} },
			sessionManager: manager,
			model: { contextWindow: 2_000 },
			modelRegistry: { streamSimple: fetchStream(url) },
			getContextUsage: () => ({
				tokens: 1_500,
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
		await host.fire("turn_end", {
			context: { llmMessages: llm },
			message: { role: "assistant" },
			outcome: "completed",
		});
		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(captured).toHaveLength(1);
		const body = captured[0];
		if (body === undefined) throw new Error("missing request");
		expect(Object.keys(body.context)).toEqual(["messages"]);
		expect(body.context.messages.slice(0, -1)).toEqual(llm);
		expect(body.context.messages).toHaveLength(2);
		expect(body.context.messages.at(-1)).toMatchObject({ role: "user" });
		expect(body.options.sessionId).toBe(manager.getSessionId());
		expect(body.options.cacheRetention).toBeUndefined();
		expect(body.options.hasSignal).toBe(true);

		const compaction = result?.entries?.find(
			(entry) => entry.type === "compaction",
		);
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		expect(compaction.summary).toContain("端到端");
		const pagePath = /read `([^`]+)`/.exec(compaction.summary ?? "")?.[1];
		expect(pagePath).toBeDefined();
		expect(await readFile(pagePath ?? "", "utf8")).toContain("## t1  user");
	});
});
