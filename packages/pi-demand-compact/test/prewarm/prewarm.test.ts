import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Config } from "../../src/config/index.ts";
import { DEFAULTS } from "../../src/config/index.ts";
import {
	estimateTokens,
	type PagePlan,
	type PageWriteTarget,
} from "../../src/pages/index.ts";
import {
	PrewarmController,
	type PrewarmJob,
	type PrewarmResult,
	type PrewarmStream,
	type PrewarmWait,
} from "../../src/prewarm/index.ts";
import { temporaryDir } from "../temporary-dir.ts";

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
	answer: (call: number) => FakeAssistant | Promise<FakeAssistant>,
): PrewarmStream & { calls: number } {
	let calls = 0;
	const stream = (() => {
		const call = ++calls;
		return { result: async () => answer(call) };
	}) as unknown as PrewarmStream & { calls: number };
	Object.defineProperty(stream, "calls", { get: () => calls });
	return stream;
}

function delayedFirstRequest() {
	let release!: () => void;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const stream = streamOf(async (call) => {
		if (call === 1) await gate;
		return assistant("p001 实现落地");
	});
	return { controller: new PrewarmController({ stream }), release };
}

function config(patch: Partial<Config["index"]> = {}): Config {
	const next = structuredClone(DEFAULTS);
	next.log.level = "silent";
	next.index = { ...next.index, ...patch };
	return next;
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

function jobOf(
	directory: string,
	options: { config?: Config } = {},
): PrewarmJob {
	const target: PageWriteTarget = {
		dir: join(directory, "pages"),
		sessionId: "session0001",
		branchLeafId: "leaf0001",
	};
	const page = pagePlan();
	const entry = {
		number: page.number,
		from: page.from,
		to: page.to,
		task: page.task,
		anchors: ["开始写代码"],
		tools: ["bash"],
		path: join(target.dir, "p001-t1-2-abcd1234.md"),
	};
	return {
		key: "leaf0001",
		messages: [{ role: "user", content: "主会话", timestamp: 1 }],
		model: { id: "model" } as PrewarmJob["model"],
		sessionId: target.sessionId,
		pages: [{ page, target, entry }],
		previous: { ours: false, summary: "", groups: [], pages: [] },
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
): Promise<{ artifact: PrewarmResult | undefined; result: PrewarmWait }> {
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
			streamOf(() => assistant("p001 实现落地：页文件怎么写")),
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
	it("limits handoff size and keeps early constraints and the next action", async () => {
		const directory = await temporaryDir();
		const job = jobOf(directory, { config: config({ memoryTokens: 160 }) });
		const { artifact } = await run(job, {
			stream: streamOf(() =>
				assistant(
					[
						"goal: Verify recovery",
						"constraints: Never publish",
						"decisions: Separate file and index",
						`progress: ${"已验证".repeat(300)}`,
						"next: Reopen the session",
						"p001 确认 pnpm test 的运行结果",
						"unknown: injected",
					].join("\n"),
				),
			),
		});
		const memory = artifact?.directory.memory ?? "";
		expect(estimateTokens(memory)).toBeLessThanOrEqual(160);
		expect(memory).toContain("constraints: Never publish");
		expect(memory).toContain("next: Reopen the session");
		expect(memory).not.toContain("injected");
		expect(memory).not.toContain("已验证");
		expect(artifact?.directory.summary).toContain("确认 pnpm test 的运行结果");
	});

	it("shares the handoff budget and keeps separate facts intact across repeated labels", async () => {
		const job = jobOf(await temporaryDir(), {
			config: config({ memoryTokens: 128 }),
		});
		const progress =
			"已复现：删除旧版本会一并删除新版镜像，导致检索结果中的引用失效。";
		const { artifact } = await run(job, {
			stream: streamOf(() =>
				assistant(
					[
						"goal: 核对镜像",
						"constraints: 只读",
						`progress: ${progress}`,
						`progress: ${"冗余".repeat(150)}`,
						"progress: 空解析尚未验证",
						"next: 查删除逻辑",
					].join("\n"),
				),
			),
		});
		const memory = artifact?.directory.memory ?? "";
		expect(estimateTokens(memory)).toBeLessThanOrEqual(128);
		expect(memory).toContain(progress);
		expect(memory).toContain("空解析尚未验证");
		expect(memory).not.toContain("冗余");
		expect(memory).toContain("next: 查删除逻辑");
	});

	it("prioritizes active limits and the next action when whole facts compete", async () => {
		const job = jobOf(await temporaryDir(), {
			config: config({ memoryTokens: 64 }),
		});
		const { artifact } = await run(job, {
			stream: streamOf(() =>
				assistant(
					[
						`progress: ${"旧".repeat(34)}`,
						"constraints: 不改代码",
						"constraints: 不改代码",
						"constraints: 不发布",
						"next: 校验文档",
					].join("\n"),
				),
			),
		});
		const memory = artifact?.directory.memory ?? "";
		expect(estimateTokens(memory)).toBeLessThanOrEqual(64);
		expect(memory.match(/不改代码/g)).toHaveLength(1);
		expect(memory).toContain("不发布");
		expect(memory).toContain("校验文档");
		expect(memory).not.toContain("旧");
	});

	it("can disable memory without disabling the page directory", async () => {
		const job = jobOf(await temporaryDir(), {
			config: config({ memoryTokens: 0 }),
		});
		const { artifact } = await run(job, {
			stream: streamOf(() => assistant("goal: Unrequested\np001 pnpm test")),
		});
		expect(artifact?.directory.memory).toBeUndefined();
		expect(artifact?.directory.summary).toContain(".md` pnpm test");
	});

	it("keeps main messages byte-identical and appends exactly one user", async () => {
		const directory = await temporaryDir();
		const job = jobOf(directory, { config: config({ maxAnchorChars: 3 }) });
		let seenContext: unknown;
		let seenOptions: unknown;
		const stream = ((_model: unknown, context: unknown, options: unknown) => {
			seenContext = context;
			seenOptions = options;
			return {
				result: async () => assistant("p001 实现落地：页文件怎么写"),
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
		expect(context.messages[1]?.content).toContain('bounds: ["开始写","ok"]');
		expect(seenOptions).toMatchObject({
			sessionId: "session0001",
		});
		expect(seenOptions).not.toHaveProperty("cacheRetention");
		expect(seenOptions).not.toHaveProperty("systemPrompt");
		expect(seenOptions).not.toHaveProperty("tools");
	});

	it.each([
		["  ", false],
		["PRIVATE_TEXT", true],
	] as const)(
		"distinguishes empty text from unrecognized output: %j",
		async (text, hasText) => {
			const job = jobOf(await temporaryDir());
			const { artifact } = await run(
				{
					...job,
					previous: { ...job.previous, memory: "- constraints: 只读" },
				},
				{ stream: streamOf(() => assistant(text)) },
			);
			expect(artifact?.stats).toMatchObject({
				stopReason: "stop",
				hasText,
				memoryFields: 0,
			});
			expect(artifact?.directory.memory).toContain("constraints: 只读");
			expect(JSON.stringify(artifact?.stats)).not.toContain("PRIVATE_TEXT");
		},
	);

	it("still builds a page entry when a completed response has no hints", async () => {
		const directory = await temporaryDir();
		const { artifact } = await run(jobOf(directory), {
			stream: streamOf(() => assistant("")),
		});

		expect(artifact?.directory.summary).toContain(
			"p001-t1-2-abcd1234.md` pnpm test",
		);
	});

	it("prefers evidence on this page and does not promote inherited tasks, tool arguments, or archive pointers", async () => {
		const job = jobOf(await temporaryDir());
		const first = job.pages[0];
		if (!first) throw new Error("missing page");
		const page = {
			...first.page,
			task: "旧任务",
			turns: [
				{
					entries: [
						{
							index: 1,
							role: "assistant",
							content: "codemode {secret}",
							evidence: "",
						},
						{
							index: 2,
							role: "codemode",
							content: "When checking output, read /tools/codemode/abcd1234.md",
							sourceBounds: ["标记"],
							evidence: "并发读取失败",
						},
						{ index: 3, role: "codemode", content: "password=private" },
					],
				},
			],
		};
		const { artifact } = await run(
			{
				...job,
				pages: [{ ...first, page, entry: { ...first.entry, anchors: [] } }],
			},
			{ stream: streamOf(() => assistant("")) },
		);
		expect(artifact?.directory.groups[0]?.topic).toBe("并发读取失败");
	});

	it("retries missed pending pages once and never rewrites an accepted topic", async () => {
		const job = jobOf(await temporaryDir());
		const first = (
			await run(job, { stream: streamOf(() => assistant("goal: 核实")) })
		).artifact;
		expect(first?.stats).toMatchObject({ pages: 1, pageHits: 0 });
		expect(first?.commit.pages[0]?.hint).toBeUndefined();
		const source = job.pages[0];
		if (!source) throw new Error("missing page");
		const refresh = {
			...job,
			retainedPages: first?.commit.pages,
			pages: [
				{ ...source, entry: { ...source.entry, number: 2, path: "p002.md" } },
			],
		};
		const second = (
			await run(refresh, { stream: streamOf(() => assistant("")) })
		).artifact;
		expect(second?.stats).toMatchObject({ pages: 2, pageHits: 0 });
		expect(second?.commit.pages[0]?.hint).toBe("pnpm test");
		expect(second?.commit.pages[1]?.hint).toBeUndefined();
		const fixed = (await run(refresh)).artifact;
		expect(fixed?.stats).toMatchObject({ pages: 2, pageHits: 1 });
		expect(fixed?.commit.pages[0]?.hint).toBe("实现落地：页文件怎么写");
	});

	it("does not count an inherited hot tool page as cold coverage", async () => {
		const job = jobOf(await temporaryDir());
		const offload = {
			number: 1,
			from: 5,
			to: 5,
			task: "tool",
			path: "tool.md",
		};
		const { artifact } = await run({
			...job,
			previous: { ours: true, summary: "", groups: [], pages: [offload] },
			pages: job.pages.map(({ entry }) => ({
				page: pagePlan(2),
				entry: { ...entry, number: 2, path: "cold.md" },
				target: job.target,
			})),
		});

		expect(artifact?.directory.pages).toContainEqual(offload);
		expect(artifact?.coveredTo).toBe(2);
	});

	it("does not send a second request for the same leaf", async () => {
		const directory = await temporaryDir();
		const job = jobOf(directory);
		const stream = streamOf(() => assistant("p001 实现落地：页文件怎么写"));
		const controller = new PrewarmController({ stream });
		controller.start(job);
		controller.start(job);
		await controller.wait(job.key, 500, undefined);

		expect(stream.calls).toBe(1);
	});
});

describe("prewarm retries", () => {
	it("remembers a background failure until retry and keeps a ready result on refresh failure", async () => {
		const job = jobOf(await temporaryDir());
		const stream = streamOf((call) =>
			call === 2
				? assistant("p001 已就绪")
				: assistant("", {
						stopReason: "error",
						errorMessage: "provider aborted connection",
					}),
		);
		const controller = new PrewarmController({ stream });
		const failure = await controller.start(job);
		expect(failure).toEqual({
			kind: "failed",
			message: "provider aborted connection",
		});
		expect(await controller.wait(job.key, 0, undefined)).toEqual(failure);

		const ready = await controller.start(job);
		expect(ready.kind).toBe("ready");
		expect(await controller.start(job)).toEqual(failure);
		expect(await controller.wait(job.key, 0, undefined)).toEqual(ready);

		const other = { ...job, key: "other-branch" };
		expect(await controller.start(other)).toEqual(failure);
		expect(await controller.wait(other.key, 0, undefined)).toEqual(failure);
		expect(controller.readyFor(job.key)).toBeUndefined();
	});

	it("retries 429 with exponential backoff then gives up", async () => {
		const directory = await temporaryDir();
		const job = jobOf(directory, {
			config: {
				...config(),
				prewarm: { leadTokens: 0, retries: 3, backoffMs: 10, waitMs: 100 },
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
		const job = jobOf(directory);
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
		const job = jobOf(directory);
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
		const job = jobOf(directory);
		const stream = streamOf(() =>
			assistant("p001 半份", { stopReason: "length" }),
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
		const job = jobOf(directory);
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

	it("ignores a cancelled wait for another branch during a refresh", async () => {
		const job = jobOf(await temporaryDir());
		const stream = streamOf((call) =>
			call === 1
				? assistant("p001 已就绪")
				: new Promise<FakeAssistant>(() => undefined),
		);
		const controller = new PrewarmController({ stream });
		const ready = await controller.start(job);
		expect(ready.kind).toBe("ready");
		controller.start(job);

		expect(await controller.wait("other", 0, AbortSignal.abort())).toEqual({
			kind: "none",
		});
		expect(controller.hasInflight(job.key)).toBe(true);
		expect(controller.readyFor(job.key)).toBe(
			ready.kind === "ready" ? ready.artifact : undefined,
		);
		expect(await controller.wait(job.key, 0, undefined)).toEqual({
			kind: "timeout",
		});
		controller.abortAll();
	});

	it("releases a replaced branch's wait even when the provider ignores abort", async () => {
		const job = jobOf(await temporaryDir());
		const controller = new PrewarmController({
			stream: (() => ({
				result: () => new Promise(() => undefined),
			})) as unknown as PrewarmStream,
		});
		controller.start(job);
		const old = controller.wait(job.key, 50, undefined);
		const next = { ...job, key: "next" };
		controller.start(next);

		expect(await old).toEqual({ kind: "aborted" });
		expect(controller.hasInflight(next.key)).toBe(true);
		controller.abortAll();
	});

	it("waits for a slow request that finishes before the deadline", async () => {
		const directory = await temporaryDir();
		const job = jobOf(directory);
		const { controller, release } = delayedFirstRequest();
		controller.start(job);

		const pending = controller.wait(job.key, 500, undefined);
		release();
		expect((await pending).kind).toBe("ready");
	});

	it("keeps the same request available after a wait timeout", async () => {
		const job = jobOf(await temporaryDir());
		const { controller, release } = delayedFirstRequest();
		const running = controller.start(job);
		expect(await controller.wait(job.key, 0, undefined)).toEqual({
			kind: "timeout",
		});
		expect(controller.start(job)).toBe(running);
		release();
		const ready = await running;
		expect(ready.kind).toBe("ready");
		expect(await controller.wait(job.key, 0, undefined)).toEqual(ready);
	});

	it("leaves no files when a ready result races with an abort", async () => {
		const directory = await temporaryDir();
		const job = jobOf(directory);
		const controller = new PrewarmController({
			stream: (() => ({
				result: async () => assistant("p001 实现落地：页文件怎么写"),
			})) as unknown as PrewarmStream,
		});
		const running = controller.start(job);
		const abort = new AbortController();
		const pending = controller.wait(job.key, 5_000, abort.signal);
		abort.abort();

		expect(await pending).toEqual({ kind: "aborted" });
		expect(await running).toEqual({ kind: "aborted" });

		expect(existsSync(join(directory, "pages"))).toBe(false);
	});

	it("does not replace a retry with a late response after Esc", async () => {
		const job = jobOf(await temporaryDir());
		const { controller, release } = delayedFirstRequest();
		const old = controller.start(job);
		const abort = new AbortController();
		const pending = controller.wait(job.key, 5_000, abort.signal);
		abort.abort();

		expect(await pending).toEqual({ kind: "aborted" });
		expect(controller.hasInflight(job.key)).toBe(false);
		const retry = await controller.start(job);
		if (retry.kind !== "ready") throw new Error("retry failed");
		release();
		expect(await old).toEqual({ kind: "aborted" });
		expect(controller.readyFor(job.key)).toBe(retry.artifact);
	});

	it("honours an already aborted wait signal", async () => {
		const directory = await temporaryDir();
		const job = jobOf(directory);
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
