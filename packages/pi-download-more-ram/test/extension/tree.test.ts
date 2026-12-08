import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createWiring } from "../../src/extension/index.ts";
import { fakeHost } from "./fake-host.ts";
import {
	branchOf,
	compactionEntryOf,
	type MessageSpec,
	waitFor,
} from "./fixture.ts";

const temps: string[] = [];

async function tempAgentDir(config: unknown): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "pi-ram-tree-"));
	temps.push(dir);
	await mkdir(join(dir, "pi-download-more-ram"), { recursive: true });
	await writeFile(
		join(dir, "pi-download-more-ram", "config.json"),
		JSON.stringify(config),
		"utf8",
	);
	return dir;
}

async function pageFiles(dir: string): Promise<string[]> {
	const pages = join(dir, "pi-download-more-ram", "pages");
	const sessions = await readdir(pages).catch(() => [] as string[]);
	const found: string[] = [];
	for (const session of sessions) {
		const names = await readdir(join(pages, session)).catch(
			() => [] as string[],
		);
		found.push(...names);
	}
	return found.sort();
}

afterEach(async () => {
	for (const dir of temps.splice(0))
		await rm(dir, { recursive: true, force: true });
});

const USAGE = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const SUMMARY_CONFIG = {
	hotZone: { minTokens: 500, minTurns: 2 },
	prewarm: { phaseMinTokens: 800 },
	summarizer: { models: ["fake/model"], retries: 0 },
};

function turns(text: string | undefined = undefined): MessageSpec[] {
	const specs: MessageSpec[] = [];
	for (let index = 0; index < 24; index += 1) {
		const turnStart = index % 6 === 0;
		specs.push({
			id: `e${index}`,
			role: turnStart ? "user" : "assistant",
			tokens: 400,
			...(index < 12 && text !== undefined ? { text } : {}),
		});
	}
	return specs;
}

describe("below the watermark", () => {
	it("leaves the session and the system prompt alone", async () => {
		const dir = await tempAgentDir({});
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: 90_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });
		const before = host.branch.length;

		await host.fire("turn_end", { turnIndex: 0 });
		const results = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(results[0]).toBeUndefined();
		expect(host.branch).toHaveLength(before);
		expect(host.usageRecords).toHaveLength(0);
		expect(host.promptReads).toBe(0);
		expect(host.events).not.toContain("before_agent_start");
		expect(host.events).not.toContain("context");
		expect(host.events).not.toContain("context_with_system");
	});
});

describe("system prompt bytes", () => {
	it("keeps getSystemPrompt() byte-identical through a whole turn", async () => {
		const dir = await tempAgentDir(SUMMARY_CONFIG);
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: 90_000, contextWindow: 200_000 },
			prompt: "SYSTEM PROMPT 只读，一个字节都不许改",
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => ({
				text: "topic: build\nfacts:\n- exit code: 1",
				provider: "fake",
				model: "model",
				usage: USAGE,
			}),
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });
		const digest = (): string =>
			createHash("sha256")
				.update(String(host.ctx.getSystemPrompt()))
				.digest("hex");
		const before = digest();

		await host.fire("turn_end", { turnIndex: 0 });
		host.setUsage({ tokens: 130_000, contextWindow: 200_000 });
		await host.fire("agent_before_settle", { outcome: "completed" });

		expect(digest()).toBe(before);
		expect(host.branch).toHaveLength(24);
	});
});

describe("teardown", () => {
	it("aborts in-flight prewarm on session_before_switch and writes no cache", async () => {
		const dir = await tempAgentDir({
			summarizer: { models: ["fake/model"], retries: 0 },
		});
		const signals: AbortSignal[] = [];
		let release: (text: string) => void = () => undefined;
		const gated = new Promise<string>((resolve) => {
			release = resolve;
		});
		const host = fakeHost({
			branch: branchOf([{ id: "e2", role: "tool", tokens: 9_000 }]),
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, _prompt, signal) => {
				signals.push(signal);
				return {
					text: await gated,
					provider: "fake",
					model: "model",
					usage: USAGE,
				};
			},
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(() => signals.length === 1);
		await host.fire("session_before_switch", { reason: "new" });
		const abortedAtSwitch = signals[0]?.aborted === true;
		release("topic: build\nfacts:\n- exit code: 1");
		await new Promise((resolve) => setImmediate(resolve));

		expect(abortedAtSwitch).toBe(true);
		expect(
			(await pageFiles(dir)).filter((name) => name.endsWith(".summary.json")),
		).toEqual([]);
	});

	it("never writes back to the dead ctx after session_shutdown", async () => {
		const dir = await tempAgentDir({});
		const host = fakeHost({ branch: branchOf(turns()) });
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => ({
				text: "topic: t",
				provider: "fake",
				model: "model",
				usage: USAGE,
			}),
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("session_shutdown", { reason: "quit" });
		await host.fire("turn_end", { turnIndex: 0 });
		await host.fire("agent_before_settle", { outcome: "completed" });
		await new Promise((resolve) => setImmediate(resolve));

		expect(await pageFiles(dir)).toEqual([]);
		expect(host.notifications).toHaveLength(0);
	});
});

describe("already summarized", () => {
	it("does not compact the same branch a second time", async () => {
		const dir = await tempAgentDir({
			...SUMMARY_CONFIG,
			watermark: { tokens: 6_000 },
		});
		// 压过之后 pi 报 null：水位判定只能靠条目估算。
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: null, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => ({
				text: "topic: build\nfacts:\n- exit code: 1",
				provider: "fake",
				model: "model",
				usage: USAGE,
			}),
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		const first = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		expect(first[0]).toBeDefined();

		// pi 应用 draft：分支末尾追加 compaction，保留 firstKeptEntryId 之后的条目，用量回到未知。
		host.setBranch([...branchOf(turns()), compactionEntryOf("c1", "e12")]);
		const again = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(again[0]).toBeUndefined();
		expect(host.usageRecords).toHaveLength(1);
	});
});

describe("/tree branch isolation", () => {
	it("reads the live branch instead of trusting the old prewarm product", async () => {
		const dir = await tempAgentDir(SUMMARY_CONFIG);
		const prompts: string[] = [];
		let reply = "topic: old\nfacts:\n- OLD-PREWARM";
		const host = fakeHost({ branch: branchOf(turns()) });
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				prompts.push(prompt);
				return { text: reply, provider: "fake", model: "model", usage: USAGE };
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });
		await host.fire("turn_end", { turnIndex: 0 });
		// 4 轮留 2 轮热区 -> 2 个封存块（e0、e6）+ 全块就绪后自动 1 次无 focus Reduce = 3 份 .summary.json。
		await waitFor(async () => {
			const files = await pageFiles(dir);
			return (
				files.filter((name) => name.endsWith(".summary.json")).length === 3
			);
		});
		expect(prompts).toHaveLength(3);

		reply = "topic: new\nfacts:\n- NEW-COMMIT";
		host.setBranch(branchOf(turns("rewritten on another branch")));
		host.setUsage({ tokens: 130_000, contextWindow: 200_000 });
		const results = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const result = results[0] as {
			entries: { type: string; summary?: string }[];
		};
		const summary =
			result.entries.find((entry) => entry.type === "compaction")?.summary ??
			"";

		// 新分支两块均重写：补算 2 块 Map + 1 次 Reduce = 3 + 3 = 6 次调用，绝不混入旧分支摘要。
		expect(prompts).toHaveLength(6);
		expect(prompts.at(-1)).not.toContain("OLD-PREWARM");
		expect(summary).toContain("NEW-COMMIT");
		expect(summary).not.toContain("OLD-PREWARM");
		expect(host.branch).toHaveLength(24);
	});
});

describe("rolling chunk prewarm and auto reduce", () => {
	it("prewarms all sealed chunks concurrently, auto-triggers no-focus Reduce, and reuses prior chunks on growth", async () => {
		const dir = await tempAgentDir({
			hotZone: { minTokens: 500, minTurns: 2 },
			prewarm: { phaseMinTokens: 2_000, maxConcurrency: 2 },
			summarizer: {
				models: ["fake/model"],
				retries: 0,
				chunkMaxTokens: 3_000,
			},
		});
		// 4 轮（每轮 2400）：前 2 轮各自封块（e0、e6），后 2 轮为热区。
		const prompts: string[] = [];
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: 90_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				prompts.push(prompt);
				return {
					text: "topic: turn\nfacts:\n- fact from chunk",
					provider: "fake",
					model: "model",
					usage: USAGE,
				};
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		// 无需第二次 turn_end：2 块 Map 就绪后立刻自动启动 1 次 Reduce，总共 3 个 .summary.json。
		await waitFor(async () => {
			const files = await pageFiles(dir);
			return (
				files.some((name) => name.startsWith("reduce-merged-")) &&
				files.filter((name) => name.startsWith("chunk-")).length === 2
			);
		});
		const afterFirst = await pageFiles(dir);
		expect(afterFirst.some((name) => name.endsWith(".md"))).toBe(false);
		expect(
			afterFirst.filter((name) => name.startsWith("chunk-e0-")),
		).toHaveLength(1);
		expect(
			afterFirst.filter((name) => name.startsWith("chunk-e6-")),
		).toHaveLength(1);
		expect(
			afterFirst.filter((name) => name.startsWith("reduce-merged-")),
		).toHaveLength(1);
		expect(prompts).toHaveLength(3);

		// 尾部追加第 5 轮（e24..e29）：热区后移，新增第 3 个封存块 e12；旧块 e0、e6 零重算。
		const grown = [
			...turns(),
			...[24, 25, 26, 27, 28, 29].map((index) => ({
				id: `e${index}`,
				role: (index === 24 ? "user" : "assistant") as "user" | "assistant",
				tokens: 400,
			})),
		];
		host.setBranch(branchOf(grown));
		await host.fire("turn_end", { turnIndex: 1 });
		await waitFor(async () => {
			const files = await pageFiles(dir);
			return (
				files.filter((name) => name.startsWith("chunk-")).length === 3 &&
				files.filter((name) => name.startsWith("reduce-merged-")).length === 2
			);
		});

		// 只补算 1 次新块 e12 的 Map + 1 次三块合流 Reduce = 3 + 2 = 5 次调用。
		expect(prompts).toHaveLength(5);
	});

	it("auto-triggers Reduce for a single sealed chunk when previousSummary exists", async () => {
		const dir = await tempAgentDir({
			hotZone: { minTokens: 500, minTurns: 2 },
			prewarm: { phaseMinTokens: 2_000 },
			summarizer: { models: ["fake/model"], retries: 0 },
		});
		// 上次压缩保留了 e6..e23（3 轮），其中热区 2 轮，热区前只有 1 个封存块（e6..e11），但有 previousSummary。
		const prompts: string[] = [];
		const host = fakeHost({
			branch: [
				...branchOf(turns()),
				compactionEntryOf("c1", "e6", "prior summary fact"),
			],
			usage: { tokens: 90_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				prompts.push(prompt);
				return {
					text: "topic: turn\nfacts:\n- merged fact",
					provider: "fake",
					model: "model",
					usage: USAGE,
				};
			},
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(async () => {
			const files = await pageFiles(dir);
			return (
				files.some((name) => name.startsWith("chunk-e6-")) &&
				files.some((name) => name.startsWith("reduce-merged-"))
			);
		});

		expect(prompts).toHaveLength(2);
		expect(prompts[1]).toContain("prior summary fact");
	});

	it("reuses persisted chunk and reduce .summary.json caches after restarting the coordinator", async () => {
		const dir = await tempAgentDir(SUMMARY_CONFIG);
		const prompts: string[] = [];
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: 90_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				prompts.push(prompt);
				return {
					text: "topic: turn\nfacts:\n- persisted fact",
					provider: "fake",
					model: "model",
					usage: USAGE,
				};
			},
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(async () => {
			const files = await pageFiles(dir);
			return (
				files.filter((name) => name.endsWith(".summary.json")).length === 3
			);
		});
		expect(prompts).toHaveLength(3);

		// 重建会话作用域（清空内存协调器）：再次 turn_end 全部从磁盘 .summary.json 回读，零模型请求。
		await host.fire("session_start", { reason: "resume" });
		await host.fire("turn_end", { turnIndex: 1 });
		await waitFor(async () => {
			await host.runCommand("ram-status");
			return /3 ready/.test(host.notifications.at(-1)?.message ?? "");
		});

		expect(prompts).toHaveLength(3);
	});

	it("aborts in-flight multi-chunk prewarm on session_before_fork and blocks disk writes and Reduce", async () => {
		const dir = await tempAgentDir(SUMMARY_CONFIG);
		const signals: AbortSignal[] = [];
		const releases: ((text: string) => void)[] = [];
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: 90_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, _prompt, signal) => {
				signals.push(signal);
				const text = await new Promise<string>((resolve) => {
					releases.push(resolve);
				});
				return { text, provider: "fake", model: "model", usage: USAGE };
			},
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(() => signals.length === 2);

		await host.fire("session_before_fork", {});
		expect(signals.every((signal) => signal.aborted)).toBe(true);

		for (const release of releases)
			release("topic: late\nfacts:\n- must not write");
		await new Promise((resolve) => setImmediate(resolve));
		await new Promise((resolve) => setImmediate(resolve));

		expect(signals).toHaveLength(2);
		expect(await pageFiles(dir)).toEqual([]);
	});
});
