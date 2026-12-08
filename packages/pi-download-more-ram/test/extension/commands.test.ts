import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createWiring } from "../../src/extension/index.ts";
import { fakeHost } from "./fake-host.ts";
import { branchOf, type MessageSpec, waitFor } from "./fixture.ts";

const temps: string[] = [];

async function tempAgentDir(config: unknown): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "pi-ram-commands-"));
	temps.push(dir);
	await mkdir(join(dir, "pi-download-more-ram"), { recursive: true });
	await writeFile(
		join(dir, "pi-download-more-ram", "config.json"),
		JSON.stringify(config),
		"utf8",
	);
	return dir;
}

afterEach(async () => {
	for (const dir of temps.splice(0))
		await rm(dir, { recursive: true, force: true });
});

const USAGE = {
	input: 10,
	output: 5,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 15,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const CONFIG = {
	hotZone: { minTokens: 500, minTurns: 2 },
	summarizer: { models: ["fake/model"], retries: 0 },
};

function turns(): MessageSpec[] {
	const specs: MessageSpec[] = [];
	for (let index = 0; index < 24; index += 1) {
		specs.push({
			id: `e${index}`,
			role: index % 6 === 0 ? "user" : "assistant",
			tokens: 400,
		});
	}
	return specs;
}

interface CompactionFixture {
	host: ReturnType<typeof fakeHost>;
	dir: string;
	prompts: string[];
	fail: { value: boolean };
}

async function fixture(
	config: Record<string, unknown> = CONFIG,
	usage: { tokens: number | null; contextWindow: number } = {
		tokens: 90_000,
		contextWindow: 200_000,
	},
	specs: MessageSpec[] = turns(),
): Promise<CompactionFixture> {
	const dir = await tempAgentDir(config);
	const prompts: string[] = [];
	const fail = { value: false };
	const host = fakeHost({ branch: branchOf(specs), usage });
	createWiring({
		env: { PI_CODING_AGENT_DIR: dir },
		ask: async (_ctx, _model, prompt) => {
			prompts.push(prompt);
			if (fail.value) throw new Error("backend down");
			return {
				text: "topic: build\nfacts:\n- exit code: 1",
				provider: "fake",
				model: "model",
				usage: USAGE,
			};
		},
		gitStatus: async () => undefined,
	})(host.host);
	await host.fire("session_start", { reason: "startup" });
	return { host, dir, prompts, fail };
}

describe("session_before_compact", () => {
	it("cancels the automatic compaction below the watermark", async () => {
		const { host } = await fixture();

		const results = await host.fire("session_before_compact", {
			preparation: { firstKeptEntryId: "e12", tokensBefore: 90_000 },
			reason: "threshold",
			willRetry: false,
			signal: new AbortController().signal,
		});

		expect(results[0]).toEqual({ cancel: true });
		expect(host.notifications).toHaveLength(0);
	});

	it("hands an overflow compaction below the watermark back to pi", async () => {
		// 扩展的估算可能低于 provider 的真实窗口：超窗重试是 pi 的恢复路径，不能 cancel。
		const { host } = await fixture();

		const results = await host.fire("session_before_compact", {
			preparation: { firstKeptEntryId: "e12", tokensBefore: 90_000 },
			reason: "overflow",
			willRetry: true,
			signal: new AbortController().signal,
		});

		expect(results[0]).toBeUndefined();
		expect(host.notifications).toHaveLength(0);
	});

	it("hands an over-the-line compaction with no plan back to pi", async () => {
		// 默认热区 16000 token 装下整段 9600 token 历史：越线但切不出计划。
		const { host, prompts } = await fixture(
			{},
			{
				tokens: 130_000,
				contextWindow: 200_000,
			},
		);

		const results = await host.fire("session_before_compact", {
			preparation: { firstKeptEntryId: "e0", tokensBefore: 130_000 },
			reason: "threshold",
			willRetry: false,
			signal: new AbortController().signal,
		});

		expect(results[0]).toBeUndefined();
		expect(prompts).toHaveLength(0);
		expect(host.notifications).toHaveLength(0);
	});

	it("hands an over-the-line manual /compact with no plan back to pi", async () => {
		// 两轮里一条 180000 token 的工具输出全落热区：越线，但本扩展切不出计划。
		const { host, prompts } = await fixture(
			{},
			{ tokens: 180_000, contextWindow: 200_000 },
			[
				{ id: "e0", role: "user", tokens: 100 },
				{ id: "e1", role: "tool", tokens: 180_000 },
			],
		);

		const results = await host.fire("session_before_compact", {
			preparation: { firstKeptEntryId: "e0", tokensBefore: 180_000 },
			reason: "manual",
			willRetry: false,
			customInstructions: "keep the tests",
			signal: new AbortController().signal,
		});

		expect(results[0]).toBeUndefined();
		expect(prompts).toHaveLength(0);
		expect(host.notifications).toHaveLength(0);
	});

	it("runs our pipeline for an automatic compaction that reached the line", async () => {
		const { host, prompts } = await fixture(CONFIG, {
			tokens: 130_000,
			contextWindow: 200_000,
		});

		const results = await host.fire("session_before_compact", {
			preparation: { firstKeptEntryId: "e12", tokensBefore: 130_000 },
			reason: "threshold",
			willRetry: false,
			signal: new AbortController().signal,
		});
		const result = results[0] as {
			compaction?: { summary: string; firstKeptEntryId: string };
		};

		expect(result.compaction?.firstKeptEntryId).toBe("e12");
		expect(result.compaction?.summary).toContain("exit code: 1");
		expect(prompts).toHaveLength(1);
	});

	it("runs our pipeline for a manual /compact and passes the focus into the prompt", async () => {
		const { host, prompts } = await fixture();

		await host.runCommand("ram-status", "只保留测试结论");
		await host.settled();
		const result = host.compactionResults.at(-1) as {
			compaction?: {
				summary: string;
				firstKeptEntryId: string;
				tokensBefore: number;
			};
		};

		expect(host.compactCalls).toEqual([
			{ customInstructions: "只保留测试结论" },
		]);
		// 未预热时手动带 focus：先跑 1 次块 Map，再跑 1 次带 focus 的 Reduce。
		expect(prompts).toHaveLength(2);
		expect(prompts[1]).toContain("只保留测试结论");
		expect(result.compaction?.firstKeptEntryId).toBe("e12");
		expect(result.compaction?.tokensBefore).toBe(90_000);
		expect(result.compaction?.summary).toContain("exit code: 1");
	});

	it("hands a failed automatic compaction back to pi instead of cancelling it", async () => {
		const { host, fail } = await fixture(CONFIG, {
			tokens: 130_000,
			contextWindow: 200_000,
		});
		fail.value = true;

		const results = await host.fire("session_before_compact", {
			preparation: { firstKeptEntryId: "e12", tokensBefore: 130_000 },
			reason: "threshold",
			willRetry: false,
			signal: new AbortController().signal,
		});

		// cancel: true 会让 pi 抛 Compaction cancelled，原生兜底被吃掉。
		expect(results[0]).toBeUndefined();
		expect(host.notifications).toHaveLength(1);
	});

	it("cancels the background request when pi aborts the compaction", async () => {
		const dir = await tempAgentDir(CONFIG);
		const controller = new AbortController();
		const seen: AbortSignal[] = [];
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, _prompt, signal) => {
				seen.push(signal);
				controller.abort();
				throw new Error("compaction cancelled by the user");
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		const results = await host.fire("session_before_compact", {
			preparation: { firstKeptEntryId: "e12", tokensBefore: 130_000 },
			reason: "threshold",
			willRetry: false,
			signal: controller.signal,
		});

		expect(seen).toHaveLength(1);
		expect(seen[0]?.aborted).toBe(true);
		expect(results[0]).toBeUndefined();
		expect(host.notifications).toHaveLength(0);
	});

	it("reports the background usage of an extension-provided summary", async () => {
		const { host } = await fixture();

		await host.runCommand("ram-status", "只保留测试结论");
		await host.settled();
		const result = host.compactionResults.at(-1) as {
			compaction?: { usage?: { totalTokens: number } };
		};

		// 未预热时手动带 focus：1 次 Map + 1 次 Reduce，两次后台调用的用量累加记账。
		expect(result.compaction?.usage?.totalTokens).toBe(2 * USAGE.totalTokens);
	});

	it("disables hot-zone context_edit and shrinks whole turns on session_before_compact", async () => {
		// 4 轮，第 3 轮（e12..e17）含一条 2000 token 大工具输出，第 4 轮（e18..e23）正常 2400 token。
		// maxTokens=2500：禁止 context_edit 后必须整轮缩掉第 3 轮，切点落到第 4 轮首条 e18，且不写 entry 冷页。
		const specs = turns();
		specs[14] = { id: "e14", role: "tool", tokens: 2_000 };
		const { host } = await fixture(
			{
				hotZone: {
					minTokens: 500,
					minTurns: 2,
					maxTokens: 2_500,
					toolOutputOffloadTokens: 800,
				},
				summarizer: { models: ["fake/model"], retries: 0 },
			},
			{ tokens: 130_000, contextWindow: 200_000 },
			specs,
		);

		const results = await host.fire("session_before_compact", {
			preparation: { firstKeptEntryId: "e12", tokensBefore: 130_000 },
			reason: "threshold",
			willRetry: false,
			signal: new AbortController().signal,
		});
		const compaction = (
			results[0] as {
				compaction?: {
					firstKeptEntryId: string;
					details: { pages: { kind: string }[] };
				};
			}
		).compaction;

		expect(compaction?.firstKeptEntryId).toBe("e18");
		expect(compaction?.details.pages.map((p) => p.kind)).toEqual([
			"turn",
			"turn",
			"turn",
		]);
	});

	it("lets a manual /compact probe an open circuit once", async () => {
		const { host, prompts, fail } = await fixture(
			{
				hotZone: { minTokens: 500, minTurns: 2 },
				summarizer: {
					models: ["fake/model"],
					retries: 0,
					maxConsecutiveFailures: 1,
				},
			},
			{ tokens: 130_000, contextWindow: 200_000 },
		);
		fail.value = true;
		await host.fire("agent_before_settle", { outcome: "completed" });
		expect(prompts).toHaveLength(1);

		fail.value = false;
		await host.runCommand("ram-status", "再试一次");
		await host.settled();
		const result = host.compactionResults.at(-1) as { compaction?: unknown };

		// 1 次失败 + 探测成功后的 1 次 Map + 1 次带 focus Reduce = 3 次调用。
		expect(prompts).toHaveLength(3);
		expect(result.compaction).toBeDefined();
	});

	it("reuses prewarmed chunk Map summaries and sends only one focused Reduce call on manual /compact <focus>", async () => {
		const { host, prompts } = await fixture(
			{
				hotZone: { minTokens: 500, minTurns: 2, maxTokens: 64_000 },
				prewarm: { phaseMinTokens: 2_000, maxConcurrency: 2 },
				summarizer: {
					models: ["fake/model"],
					retries: 0,
					chunkMaxTokens: 3_000,
				},
			},
			{ tokens: 90_000, contextWindow: 200_000 },
		);

		// 预热 2 个封存块 + 1 次无 focus Reduce = 3 次调用。
		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(() => prompts.length === 3);

		await host.runCommand("ram-status", "仅保留测试结论");
		await host.settled();
		const result = host.compactionResults.at(-1) as {
			compaction?: {
				summary: string;
				firstKeptEntryId: string;
				usage?: { totalTokens: number };
			};
		};

		// 零重算块原文：只新增 1 次带 focus 的 Reduce 调用。
		expect(prompts).toHaveLength(4);
		expect(prompts[3]).toContain("Chunk summaries (chronological):");
		expect(prompts[3]).toContain("Focus:");
		expect(prompts[3]).toContain("仅保留测试结论");
		expect(result.compaction?.firstKeptEntryId).toBe("e12");
		expect(result.compaction?.usage?.totalTokens).toBe(USAGE.totalTokens);
	});
});

describe("failure reporting", () => {
	it("notifies once with the provider reason and stays silent while cooling down", async () => {
		const { host, fail } = await fixture(CONFIG, {
			tokens: 130_000,
			contextWindow: 200_000,
		});
		fail.value = true;

		await host.fire("agent_before_settle", { outcome: "completed" });
		expect(host.notifications).toHaveLength(1);
		expect(host.notifications[0]?.message).toContain("backend down");

		// 冷却期内的纯跳过不携带新信息：不再刷屏。
		await host.fire("agent_before_settle", { outcome: "completed" });
		expect(host.notifications).toHaveLength(1);
	});

	it("merges the circuit transition into the failure notice", async () => {
		const { host, fail } = await fixture(
			{
				hotZone: { minTokens: 500, minTurns: 2 },
				summarizer: {
					models: ["fake/model"],
					retries: 0,
					maxConsecutiveFailures: 1,
				},
			},
			{ tokens: 130_000, contextWindow: 200_000 },
		);
		fail.value = true;

		await host.fire("agent_before_settle", { outcome: "completed" });
		expect(host.notifications).toHaveLength(1);
		expect(host.notifications[0]?.message).toContain("Circuit opened");

		// 熔断已开之后的跳过一律静默。
		await host.fire("agent_before_settle", { outcome: "completed" });
		expect(host.notifications).toHaveLength(1);
	});

	it("shows the last error and the remaining cooldown in /ram-status", async () => {
		const { host, fail } = await fixture(CONFIG, {
			tokens: 130_000,
			contextWindow: 200_000,
		});
		fail.value = true;
		await host.fire("agent_before_settle", { outcome: "completed" });

		await host.runCommand("ram-status");

		const message = host.notifications.at(-1)?.message ?? "";
		expect(message).toMatch(/^circuit: cooling_down/m);
		expect(message).toContain("last error: backend down");
		expect(message).toMatch(/retry in 300s/);
	});

	it("keeps a failed prewarm out of the compaction circuit", async () => {
		const dir = await tempAgentDir({
			hotZone: { minTokens: 500, minTurns: 2 },
			summarizer: {
				models: ["fake/model"],
				retries: 0,
				maxConsecutiveFailures: 1,
			},
		});
		let warming = true;
		const specs = turns();
		specs.push({ id: "e24", role: "tool", tokens: 9_000 });
		const host = fakeHost({
			branch: branchOf(specs),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => {
				if (warming) {
					warming = false;
					throw new Error("400 MissingSessionID");
				}
				return {
					text: "topic: build\nfacts:\n- exit code: 1",
					provider: "fake",
					model: "model",
					usage: USAGE,
				};
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(() => !warming);

		const results = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		expect(results[0]).toBeDefined();

		await host.runCommand("ram-status");
		const message = host.notifications.at(-1)?.message ?? "";
		expect(message).toMatch(/^prewarm circuit: circuit_open/m);
		expect(message).toContain("last error: 400 MissingSessionID");
		expect(message).toMatch(/^circuit: idle/m);
	});
});

describe("/ram-status", () => {
	it("prints watermark, prewarm and circuit state without writing any entry", async () => {
		const { host } = await fixture();
		const before = host.branch.length;

		await host.runCommand("ram-status");

		const message = host.notifications.at(-1)?.message ?? "";
		expect(message).toMatch(/^watermark:/m);
		expect(message).toMatch(/^prewarm:/m);
		expect(message).toMatch(/^circuit:/m);
		expect(host.branch).toHaveLength(before);
		expect(host.usageRecords).toHaveLength(0);
		expect(host.compactCalls).toHaveLength(0);
	});

	it("shows the estimated usage when the host reports null", async () => {
		// 压缩刚结束时宿主返回 tokens: null，直到下一次模型回复。规划侧本来就有估算兜底。
		const { host } = await fixture(CONFIG, {
			tokens: null,
			contextWindow: 200_000,
		});

		await host.runCommand("ram-status");

		const message = host.notifications.at(-1)?.message ?? "";
		expect(message).toMatch(/used 9600 \(estimated\)/);
		expect(message).not.toContain("used unknown");
	});

	it("shows the reported usage without an estimate marker", async () => {
		const { host } = await fixture();

		await host.runCommand("ram-status");

		const message = host.notifications.at(-1)?.message ?? "";
		expect(message).toContain("used 90000");
		expect(message).not.toContain("estimated");
	});

	it("prints four lines when the session reports no window", async () => {
		// 宿主没报窗口时走同一条兜底公式：watermark.tokens + smallWindowReserveTokens。
		const { host } = await fixture();
		host.setUsage(undefined);

		await host.runCommand("ram-status");

		const lines = (host.notifications.at(-1)?.message ?? "").split("\n");
		expect(lines).toHaveLength(4);
		expect(lines[0]).toContain("window 144384");
		expect(lines[0]).toContain("used 9600 (estimated)");
	});

	it("prints four lines when no session is active", async () => {
		const dir = await tempAgentDir(CONFIG);
		const host = fakeHost();
		createWiring({ env: { PI_CODING_AGENT_DIR: dir } })(host.host);

		await host.runCommand("ram-status");

		const lines = (host.notifications.at(-1)?.message ?? "").split("\n");
		expect(lines).toHaveLength(4);
		expect(lines[0]).toBe("watermark: unavailable (config: no active session)");
	});

	it("reports the config error when the file is invalid", async () => {
		const dir = await tempAgentDir({ nope: true });
		const host = fakeHost({ usage: { tokens: 0, contextWindow: 200_000 } });
		createWiring({ env: { PI_CODING_AGENT_DIR: dir } })(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.runCommand("ram-status");

		const message = host.notifications.at(-1)?.message ?? "";
		expect(message).toMatch(/^watermark:/m);
		expect(message).toContain("invalid config");
		expect(message).toContain("config.json");
		expect(message.split("\n")).toHaveLength(4);
	});
});
