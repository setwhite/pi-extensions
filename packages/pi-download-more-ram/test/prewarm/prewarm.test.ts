import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Config } from "../../src/config/index.ts";
import { DEFAULTS } from "../../src/config/index.ts";
import type { PageListEntry, PageRef } from "../../src/directory/index.ts";
import type { PagePlan, PageWriteTarget } from "../../src/pages/index.ts";
import {
	type PreparedCompaction,
	PrewarmController,
	type PrewarmJob,
	type PrewarmStream,
	type PrewarmWait,
} from "../../src/prewarm/index.ts";

const USAGE = {
	input: 10,
	output: 5,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 15,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

type FakeAssistant = {
	role: "assistant";
	content: { type: "text"; text: string }[];
	api: string;
	provider: string;
	model: string;
	responseModel?: string;
	usage: typeof USAGE;
	stopReason: string;
	errorMessage?: string;
	timestamp: number;
};

function assistant(
	text: string,
	patch: Partial<FakeAssistant> = {},
): FakeAssistant {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "anthropic-messages",
		provider: "fake",
		model: "model",
		usage: USAGE,
		stopReason: "stop",
		timestamp: 1,
		...patch,
	};
}

function streamOf(
	answer: (call: number) => FakeAssistant,
): PrewarmStream & { calls: number } {
	let calls = 0;
	const stream = (() => {
		calls += 1;
		return { result: async () => answer(calls) };
	}) as unknown as PrewarmStream & { calls: number };
	Object.defineProperty(stream, "calls", { get: () => calls });
	return stream;
}

function config(patch: Partial<Config["index"]> = {}): Config {
	const next = structuredClone(DEFAULTS);
	next.log.level = "silent";
	next.index = { ...next.index, ...patch };
	return next;
}

const temps: string[] = [];

async function temporaryDir(): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "pi-download-ram-prewarm-"));
	temps.push(directory);
	return directory;
}

afterEach(async () => {
	for (const directory of temps.splice(0)) {
		await rm(directory, { recursive: true, force: true });
	}
});

function pageList(number = 1, task = "实现落地"): PageListEntry {
	return {
		number,
		from: 1,
		to: 2,
		task,
		anchors: ["开始写代码"],
		tools: ["bash"],
	};
}

function pagePlan(number = 1, task = "实现落地"): PagePlan {
	return {
		number,
		from: 1,
		to: 2,
		task,
		turns: [
			{
				entries: [
					{ index: 1, role: "user", content: "开始写代码" },
					{ index: 2, role: "bash", tool: "pnpm test", content: "ok" },
				],
			},
		],
		tokens: 10,
		bytes: 20,
	};
}

async function jobOf(
	directory: string,
	options: {
		config?: Config;
		pages?: readonly PageListEntry[];
		plans?: readonly PagePlan[];
		previous?: PrewarmJob["previous"];
		pageRefs?: readonly PageRef[];
	} = {},
): Promise<PrewarmJob> {
	const target: PageWriteTarget = {
		dir: join(directory, "pages"),
		sessionId: "session0001",
		branchLeafId: "leaf0001",
	};
	const pages = options.pages ?? [pageList()];
	const plans = options.plans ?? [pagePlan()];
	const pageRefs =
		options.pageRefs ??
		pages.map((entry) => ({
			number: entry.number,
			from: entry.from,
			to: entry.to,
			task: entry.task,
			anchors: entry.anchors,
			tools: entry.tools,
			path: join(target.dir, "p001-t1-2-abcd1234.md"),
		}));
	return {
		key: "leaf0001",
		messages: [{ role: "user", content: "主会话", timestamp: 1 }],
		model: { id: "model" } as PrewarmJob["model"],
		sessionId: target.sessionId,
		pageRefs,
		pageList: pages,
		pages: plans.map((page, index) => ({
			page,
			target,
			entry: pages[index] ?? pageList(page.number),
		})),
		previous: options.previous ?? { ours: false, groups: [] },
		target,
		config: options.config ?? config(),
	};
}

async function run(
	job: PrewarmJob,
	options: {
		stream?: PrewarmStream;
		sleep?: (ms: number) => Promise<void>;
	} = {},
): Promise<{ artifact: PreparedCompaction | undefined; result: PrewarmWait }> {
	let sleeper = options.sleep;
	if (sleeper !== undefined) {
		const record = sleeper;
		sleeper = async (ms) => {
			await record(ms);
		};
	}
	const controller = new PrewarmController({
		stream:
			options.stream ??
			streamOf(() => assistant("p001-001 实现落地\n> 页文件怎么写 -> p001")),
		now: () => 1_000,
		...(sleeper === undefined
			? {}
			: {
					sleep: async (ms, signal) => {
						signal.throwIfAborted();
						await sleeper?.(ms);
					},
				}),
	});
	controller.start(job);
	const waited = await controller.wait(job.key, 500, undefined);
	return {
		artifact: waited.kind === "ready" ? waited.artifact : undefined,
		result: waited,
	};
}

describe("prewarm request", () => {
	it("keeps main messages byte-identical and appends exactly one user", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory);
		let seenContext: unknown;
		let seenOptions: unknown;
		const stream = ((_model: unknown, context: unknown, options: unknown) => {
			seenContext = context;
			seenOptions = options;
			return {
				result: async () =>
					assistant("p001-001 实现落地\n> 页文件怎么写 -> p001"),
			};
		}) as unknown as PrewarmStream;
		await run(job, { stream });

		const context = seenContext as {
			messages: { role: string; content: unknown }[];
		};
		expect(Object.keys(context)).toEqual(["messages"]);
		expect(context.messages.slice(0, 1)).toEqual(job.messages);
		expect(context.messages).toHaveLength(2);
		expect(context.messages[1]?.role).toBe("user");
		expect(context.messages[1]?.content).toContain("Pages:");
		expect(context.messages[1]?.content).toContain("p001");
		expect(seenOptions).toMatchObject({
			sessionId: "session0001",
		});
		expect(seenOptions).not.toHaveProperty("cacheRetention");
		expect(seenOptions).not.toHaveProperty("systemPrompt");
		expect(seenOptions).not.toHaveProperty("tools");
	});

	it("does not send a second request for the same leaf", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory);
		const stream = streamOf(() =>
			assistant("p001-001 实现落地\n> 页文件怎么写 -> p001"),
		);
		const controller = new PrewarmController({ stream });
		controller.start(job);
		controller.start(job);
		await controller.wait(job.key, 500, undefined);

		expect(stream.calls).toBe(1);
	});
});

describe("prewarm retries", () => {
	it("retries 429 with exponential backoff then gives up", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory, {
			config: {
				...config(),
				prewarm: { retries: 3, backoffMs: 10, waitMs: 100 },
			},
		});
		const delays: number[] = [];
		const stream = streamOf(() =>
			assistant("", { stopReason: "error", errorMessage: "429 rate limited" }),
		);
		const { result } = await run(job, {
			stream,
			sleep: async (ms) => {
				delays.push(ms);
			},
		});

		expect(result.kind).toBe("failed");
		expect(stream.calls).toBe(4);
		expect(delays).toEqual([10, 20, 40]);
	});

	it("does not retry auth failures", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory);
		const stream = streamOf(() =>
			assistant("", { stopReason: "error", errorMessage: "401 unauthorized" }),
		);
		const delays: number[] = [];
		await run(job, {
			stream,
			sleep: async (ms) => {
				delays.push(ms);
			},
		});

		expect(stream.calls).toBe(1);
		expect(delays).toEqual([]);
	});

	it("does not retry an unclassified provider error", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory);
		const stream = streamOf(() =>
			assistant("", {
				stopReason: "error",
				errorMessage: "unexpected response shape",
			}),
		);
		const delays: number[] = [];
		const { result } = await run(job, {
			stream,
			sleep: async (ms) => {
				delays.push(ms);
			},
		});

		expect(result).toEqual({
			kind: "failed",
			message: "unexpected response shape",
		});
		expect(stream.calls).toBe(1);
		expect(delays).toEqual([]);
	});

	it("fails without writing a half directory when output is truncated", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory);
		const stream = streamOf(() =>
			assistant("p001-001 半份", { stopReason: "length" }),
		);
		const { artifact, result } = await run(job, { stream });

		expect(result.kind).toBe("failed");
		expect(artifact).toBeUndefined();
		expect(existsSync(join(directory, "pages"))).toBe(false);
	});
});

describe("prewarm abort and wait", () => {
	it("returns aborted and leaves no files when the branch switches mid-request", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory);
		const stream = ((_model: unknown, _context: unknown, options: never) => {
			const signal = (options as { signal: AbortSignal }).signal;
			return {
				result: () =>
					new Promise((_resolve, reject) => {
						signal.addEventListener("abort", () => {
							const error = new Error("aborted");
							error.name = "AbortError";
							reject(error);
						});
					}),
			};
		}) as unknown as PrewarmStream;
		const controller = new PrewarmController({ stream });
		controller.start(job);
		const pending = controller.wait(job.key, 500, undefined);
		controller.abortAll();

		expect(await pending).toEqual({ kind: "aborted" });
		expect(existsSync(join(directory, "pages"))).toBe(false);
	});

	it("waits for a slow request that finishes before the deadline", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory);
		const controller = new PrewarmController({
			stream: (() => ({
				result: async () => {
					await new Promise((resolve) => setTimeout(resolve, 10));
					return assistant("p001-001 实现落地\n> 页文件怎么写 -> p001");
				},
			})) as unknown as PrewarmStream,
		});
		controller.start(job);

		const result = await controller.wait(job.key, 500, undefined);

		expect(result.kind).toBe("ready");
	});

	it("times out without resolving the request", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory);
		const controller = new PrewarmController({
			stream: (() => ({
				result: () => new Promise(() => undefined),
			})) as unknown as PrewarmStream,
		});
		controller.start(job);

		const result = await controller.wait(job.key, 10, undefined);

		expect(result).toEqual({ kind: "timeout" });
		controller.abortAll();
	});

	it("leaves no files when a ready result races with an abort", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory);
		const controller = new PrewarmController({
			stream: (() => ({
				result: async () =>
					assistant("p001-001 实现落地\n> 页文件怎么写 -> p001"),
			})) as unknown as PrewarmStream,
		});
		controller.start(job);
		const abort = new AbortController();
		const pending = controller.wait(job.key, 5_000, abort.signal);
		abort.abort();

		await pending;
		await new Promise((resolve) => setTimeout(resolve, 50));

		expect(existsSync(join(directory, "pages"))).toBe(false);
	});

	it("aborts the in-flight request when the wait signal aborts", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory);
		const controller = new PrewarmController({
			stream: (() => ({
				result: async () => {
					await new Promise((resolve) => setTimeout(resolve, 40));
					return assistant("p001-001 实现落地\n> 页文件怎么写 -> p001");
				},
			})) as unknown as PrewarmStream,
		});
		controller.start(job);
		const abort = new AbortController();
		const pending = controller.wait(job.key, 5_000, abort.signal);
		abort.abort();

		expect(await pending).toEqual({ kind: "aborted" });
		expect(controller.hasInflight(job.key)).toBe(false);
		await new Promise((resolve) => setTimeout(resolve, 80));

		expect(controller.readyFor(job.key)).toBeUndefined();
		expect(existsSync(join(directory, "pages"))).toBe(false);
	});

	it("honours an already aborted wait signal", async () => {
		const directory = await temporaryDir();
		const job = await jobOf(directory);
		const controller = new PrewarmController({
			stream: (() => ({
				result: () => new Promise(() => undefined),
			})) as unknown as PrewarmStream,
		});
		controller.start(job);
		const abort = new AbortController();
		abort.abort();

		expect(await controller.wait(job.key, 100, abort.signal)).toEqual({
			kind: "aborted",
		});
		controller.abortAll();
	});
});
