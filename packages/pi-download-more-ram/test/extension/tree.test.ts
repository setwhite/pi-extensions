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
			...(index < 2 && text !== undefined ? { text } : {}),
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

		// pi 应用 draft：分支上多一条 compaction，用量回到未知。
		host.setBranch([compactionEntryOf("c1", "e12"), ...branchOf(turns())]);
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
		await waitFor(async () =>
			(await pageFiles(dir)).some((name) => name.endsWith(".summary.json")),
		);
		expect(prompts).toHaveLength(1);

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

		expect(prompts).toHaveLength(2);
		expect(prompts[1]).not.toContain("OLD-PREWARM");
		expect(summary).toContain("NEW-COMMIT");
		expect(summary).not.toContain("OLD-PREWARM");
		expect(host.branch).toHaveLength(24);
	});
});
