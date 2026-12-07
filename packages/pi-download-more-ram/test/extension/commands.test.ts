import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createWiring } from "../../src/extension/index.ts";
import { fakeHost } from "./fake-host.ts";
import { branchOf, type MessageSpec } from "./fixture.ts";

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
		expect(prompts).toHaveLength(1);
		expect(prompts[0]).toContain("只保留测试结论");
		expect(result.compaction?.firstKeptEntryId).toBe("e12");
		expect(result.compaction?.tokensBefore).toBe(90_000);
		expect(result.compaction?.summary).toContain("exit code: 1");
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

		expect(prompts).toHaveLength(2);
		expect(result.compaction).toBeDefined();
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

	it("reports the config error when the file is invalid", async () => {
		const dir = await tempAgentDir({ nope: true });
		const host = fakeHost({ usage: { tokens: 0, contextWindow: 200_000 } });
		createWiring({ env: { PI_CODING_AGENT_DIR: dir } })(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.runCommand("ram-status");

		const message = host.notifications.at(-1)?.message ?? "";
		expect(message).toMatch(/^watermark:/m);
		expect(message).toContain("config:");
	});
});
