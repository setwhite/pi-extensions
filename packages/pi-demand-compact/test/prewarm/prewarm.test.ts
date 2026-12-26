import { createServer } from "node:http";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import type { PagePlan, PageWriteTarget } from "../../src/pages/index.ts";
import {
	PrewarmController,
	type PrewarmJob,
	type PrewarmStream,
} from "../../src/prewarm/index.ts";
import { temporaryDir } from "../temporary-dir.ts";

const USAGE = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function config(patch: (config: Config) => void = () => undefined): Config {
	const next = structuredClone(DEFAULTS);
	next.log.level = "silent";
	next.index.memoryTokens = 0;
	next.prewarm.waitMs = 50;
	patch(next);
	return next;
}

function answer(text: string): ReturnType<PrewarmStream> {
	return {
		result: async () => ({
			role: "assistant",
			content: [{ type: "text", text }],
			api: "anthropic-messages",
			provider: "fake",
			model: "model",
			usage: USAGE,
			stopReason: "stop",
			timestamp: 1,
		}),
	} as unknown as ReturnType<PrewarmStream>;
}

function pending(): ReturnType<PrewarmStream> {
	return {
		result: () => new Promise(() => undefined),
	} as unknown as ReturnType<PrewarmStream>;
}

function page(number: number): PagePlan {
	return {
		number,
		from: number,
		to: number,
		task: "实现落地",
		turns: [
			{
				entries: [{ index: number, role: "user", content: "实现落地" }],
			},
		],
		tokens: 1,
		bytes: 1,
	};
}

async function jobOf(overrides: Partial<PrewarmJob> = {}): Promise<PrewarmJob> {
	const directory = await temporaryDir();
	const target: PageWriteTarget = {
		dir: join(directory, "pages"),
		sessionId: "session0001",
		branchLeafId: "leaf0001",
	};
	const pages = [1, 2].map((number) => ({
		page: page(number),
		target,
		entry: {
			number,
			from: number,
			to: number,
			task: "实现落地",
			path: join(
				target.dir,
				`p${String(number).padStart(3, "0")}-t${number}-${number}-abcd1234.md`,
			),
			anchors: ["实现落地"],
			tools: [] as string[],
		},
	}));
	return {
		key: "snapshot",
		cycle: "cycle",
		cutIndex: 2,
		messages: [{ role: "user", content: "主会话", timestamp: 1 }],
		model: { id: "model" } as PrewarmJob["model"],
		sessionId: target.sessionId,
		pages,
		previous: { ours: false, summary: "", groups: [], pages: [] },
		target,
		config: config(),
		...overrides,
	};
}

it("keeps Codex prewarm off the conversation WebSocket without losing its prompt cache key", async () => {
	const directory = await temporaryDir();
	const runtime = await ModelRuntime.create({
		authPath: join(directory, "auth.json"),
		modelsPath: null,
		refreshOnCreate: false,
	});
	const upgrades: string[] = [];
	const requests: unknown[] = [];
	const server = createServer((request, response) => {
		request.resume();
		response.setHeader("content-type", "text/event-stream");
		const item = {
			type: "message",
			id: "msg_1",
			role: "assistant",
			content: [{ type: "output_text", text: "p001 一\np002 二" }],
		};
		response.write(
			`data: ${JSON.stringify({ type: "response.output_item.done", output_index: 0, item })}\n\n`,
		);
		response.end(
			'data: {"type":"response.completed","response":{"status":"completed","output":[]}}\n\n',
		);
	});
	server.on("upgrade", (request, socket) => {
		upgrades.push(request.url ?? "");
		socket.destroy();
	});
	onTestFinished(
		() => new Promise<void>((resolve) => server.close(() => resolve())),
	);
	try {
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(0, "127.0.0.1", resolve);
		});
		const address = server.address();
		if (!address || typeof address === "string")
			throw new Error("No local port");
		const { port } = address;
		// Pi's Codex adapter reads an account ID before opening either transport.
		const claims = Buffer.from(
			JSON.stringify({
				"https://api.openai.com/auth": { chatgpt_account_id: "local" },
			}),
		).toString("base64");
		runtime.registerProvider("loopback", {
			api: "openai-codex-responses",
			baseUrl: `http://127.0.0.1:${port}`,
			apiKey: `local.${claims}.local`,
			models: [
				{
					id: "codex",
					name: "Codex",
					contextWindow: 128_000,
					maxTokens: 4096,
					input: ["text"],
					reasoning: true,
					cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				},
			],
		});
		const model = runtime.getModel("loopback", "codex");
		if (!model) throw new Error("Missing local Codex model");
		const job = await jobOf({
			model,
			config: config((c) => {
				c.prewarm.waitMs = 3000;
			}),
		});
		const controller = new PrewarmController({
			stream: (m, context, options) =>
				runtime.streamSimple(m, context, {
					...options,
					onPayload(payload) {
						requests.push(payload);
					},
				}),
		});
		const result = await controller.start(job);
		expect(upgrades).toEqual([]);
		expect(requests).toMatchObject([{ prompt_cache_key: job.sessionId }]);
		expect(result).toMatchObject({ kind: "ready" });
	} finally {
		await runtime.dispose();
	}
});

describe("prewarm controller", () => {
	it("starts once per snapshot and keeps the ready result", async () => {
		let release = (): void => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const stream = vi.fn(() => ({
			result: async () => {
				await gate;
				return answer("p001 一\np002 二").result();
			},
		})) as unknown as PrewarmStream;
		const controller = new PrewarmController({ stream });
		const job = await jobOf();
		const first = controller.start(job);
		const second = controller.start(job);
		expect(second).toBe(first);
		expect(stream).toHaveBeenCalledTimes(1);
		release();
		expect(await first).toMatchObject({ kind: "ready" });
		expect(controller.readyFor(job.key)).toBeDefined();
		expect(await controller.start(job)).toMatchObject({ kind: "ready" });
		expect(stream).toHaveBeenCalledTimes(1);
	});

	it("keeps a failed result without retrying the model", async () => {
		const stream = vi.fn<PrewarmStream>(() => {
			throw new Error("429 rate limit");
		});
		const controller = new PrewarmController({ stream });
		const job = await jobOf();
		const result = await controller.start(job);
		expect(result).toEqual({ kind: "failed", message: "429 rate limit" });
		expect(await controller.start(job)).toEqual(result);
		expect(stream).toHaveBeenCalledTimes(1);
	});

	it("times out once even if the provider ignores cancellation", async () => {
		const stream = vi.fn(pending) as unknown as PrewarmStream;
		const controller = new PrewarmController({ stream });
		const job = await jobOf({ config: config((c) => (c.prewarm.waitMs = 5)) });
		expect(await controller.start(job)).toEqual({
			kind: "failed",
			message: "timed out after 5ms",
		});
		expect(stream).toHaveBeenCalledTimes(1);
	});

	it("puts the whole user request in working memory even when page anchors are short", async () => {
		const request = [
			"1. 把那个测试给我修掉。类似的问题也修掉。",
			"2. 我再问问你，demand-compact的运行逻辑是什么样的？",
			"3. 修subagent扩展，确定能解决问题吗？",
		].join("\n");
		const job = await jobOf({
			config: config((c) => {
				c.index.memoryTokens = 1024;
			}),
		});
		const first = job.pages[0];
		const second = job.pages[1];
		if (!first || !second) throw new Error("missing test pages");
		const stream = vi.fn(() =>
			answer("p001 一\np002 二\n## Working state\n模型摘要"),
		) as unknown as PrewarmStream;
		const controller = new PrewarmController({ stream });

		const result = await controller.start({
			...job,
			pages: [
				{
					...first,
					entry: { ...first.entry, anchors: ["截断的锚点"] },
					page: {
						...first.page,
						task: "截断的任务",
						turns: [
							{
								entries: [{ index: 1, role: "user", content: request }],
							},
						],
					},
				},
				{
					...second,
					page: {
						...second.page,
						turns: [
							{
								entries: [{ index: 2, role: "assistant", content: "完成" }],
							},
						],
					},
				},
			],
		});

		expect(result.kind).toBe("ready");
		if (result.kind !== "ready") return;
		expect(result.artifact.directory.memory).toContain(request);
	});

	it.each([
		["p001 一", "missing hints for p2"],
		["p001 一\np002 二", "missing working state section"],
		["p001 一\np002 二\n## Working state", "empty working state section"],
	])(
		"rejects invalid output without sending a correction: %s",
		async (text, message) => {
			const stream = vi.fn(() => answer(text));
			const controller = new PrewarmController({ stream });
			const job = await jobOf({
				config: config((c) => (c.index.memoryTokens = 1024)),
			});
			expect(await controller.start(job)).toEqual({ kind: "failed", message });
			expect(stream).toHaveBeenCalledTimes(1);
		},
	);

	it("waits until the run finishes and cancels on signal", async () => {
		const stream = vi.fn(pending) as unknown as PrewarmStream;
		const controller = new PrewarmController({ stream });
		const job = await jobOf();
		void controller.start(job);
		const abort = new AbortController();
		const waiting = controller.wait(job.key, abort.signal);
		abort.abort();
		expect(await waiting).toEqual({ kind: "aborted" });
		expect(controller.hasInflight(job.key)).toBe(false);
	});

	it("ignores a late response after abortAll", async () => {
		let release = (): void => undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const stream = (() => ({
			result: async () => {
				await gate;
				return answer("p001 一\np002 二").result();
			},
		})) as unknown as PrewarmStream;
		const controller = new PrewarmController({ stream });
		const job = await jobOf();
		const pendingResult = controller.start(job);
		controller.abortAll();
		release();
		expect(await pendingResult).toEqual({ kind: "aborted" });
		expect(controller.readyFor(job.key)).toBeUndefined();
	});
});
