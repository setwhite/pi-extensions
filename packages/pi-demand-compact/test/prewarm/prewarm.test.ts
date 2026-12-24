import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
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

	it("retries failures three times with 1s, 2s and 4s backoff, then fails", async () => {
		const stream = vi.fn(() => {
			throw new Error("429 rate limit");
		}) as unknown as PrewarmStream;
		const sleeps: number[] = [];
		const retries: number[] = [];
		const controller = new PrewarmController({
			stream,
			sleep: async (ms) => {
				sleeps.push(ms);
			},
		});
		const job = await jobOf();
		const result = await controller.start(job, {
			onRetry: (retry) => retries.push(retry.attempt),
		});
		expect(result).toEqual({ kind: "failed", message: "429 rate limit" });
		expect(stream).toHaveBeenCalledTimes(4);
		expect(sleeps).toEqual([1000, 2000, 4000]);
		expect(retries).toEqual([1, 2, 3]);
	});

	it("treats a per-attempt timeout as failure and succeeds on a later attempt", async () => {
		const stream = vi
			.fn<PrewarmStream>()
			.mockReturnValueOnce(pending())
			.mockReturnValueOnce(answer("p001 一\np002 二"));
		const sleeps: number[] = [];
		const controller = new PrewarmController({
			stream,
			sleep: async (ms) => {
				sleeps.push(ms);
			},
		});
		const job = await jobOf({ config: config((c) => (c.prewarm.waitMs = 10)) });
		const result = await controller.start(job);
		expect(result.kind).toBe("ready");
		expect(stream).toHaveBeenCalledTimes(2);
		expect(sleeps).toEqual([1000]);
	});

	it("closes with a timeout failure after all attempts hang", async () => {
		const stream = vi.fn(pending) as unknown as PrewarmStream;
		const controller = new PrewarmController({
			stream,
			sleep: async () => undefined,
		});
		const job = await jobOf({ config: config((c) => (c.prewarm.waitMs = 5)) });
		const result = await controller.start(job);
		expect(result).toEqual({
			kind: "failed",
			message: "timed out after 5ms",
		});
		expect(stream).toHaveBeenCalledTimes(4);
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

	it("asks the model to fix missing hints on retry and succeeds", async () => {
		const calls: string[] = [];
		const stream = vi.fn<PrewarmStream>((_model, context) => {
			const last = context.messages.at(-1);
			calls.push(
				typeof last?.content === "string"
					? last.content
					: JSON.stringify(last?.content),
			);
			return calls.length === 1
				? answer("p001 一")
				: answer("p001 一\np002 二");
		});
		const controller = new PrewarmController({
			stream,
			sleep: async () => undefined,
		});
		const job = await jobOf();
		const result = await controller.start(job);
		expect(result.kind).toBe("ready");
		expect(calls).toHaveLength(2);
		expect(calls[1]).toContain("Previous reply was invalid");
		expect(calls[1]).toContain("p2");
	});

	it("retries missing or empty working state until the model writes it", async () => {
		const calls: string[] = [];
		const replies = [
			"p001 一\np002 二",
			"p001 一\np002 二\n## Working state",
			"p001 一\np002 二\n## Working state\n模型摘要",
		];
		const stream = vi.fn<PrewarmStream>((_model, context) => {
			const last = context.messages.at(-1);
			calls.push(
				typeof last?.content === "string"
					? last.content
					: JSON.stringify(last?.content),
			);
			return answer(replies[calls.length - 1] ?? "");
		});
		const controller = new PrewarmController({
			stream,
			sleep: async () => undefined,
		});
		const job = await jobOf({
			config: config((c) => {
				c.index.memoryTokens = 1024;
			}),
		});
		const result = await controller.start(job);
		expect(result.kind).toBe("ready");
		expect(calls).toHaveLength(3);
		expect(calls[1]).toContain("missing working state section");
		expect(calls[2]).toContain("empty working state section");
	});

	it("fails after retries when output stays invalid", async () => {
		const stream = vi.fn(() => answer("p001 一")) as unknown as PrewarmStream;
		const controller = new PrewarmController({
			stream,
			sleep: async () => undefined,
		});
		const job = await jobOf();
		const result = await controller.start(job);
		expect(result).toEqual({
			kind: "failed",
			message: "missing hints for p2",
		});
		expect(stream).toHaveBeenCalledTimes(4);
	});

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
