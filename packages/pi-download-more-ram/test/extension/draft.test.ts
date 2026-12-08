import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ArchivedPage } from "../../src/cold-page/index.ts";
import { createWiring } from "../../src/extension/index.ts";
import { fakeHost } from "./fake-host.ts";
import {
	branchOf,
	deferred,
	type MessageSpec,
	pageFilesOf,
	tick,
	waitFor,
} from "./fixture.ts";

const temps: string[] = [];

async function tempAgentDir(config: unknown): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "pi-ram-draft-"));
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
	input: 100,
	output: 60,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 160,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const REPLY = "topic: build log\nfacts:\n- exit code: 1";

/** 24 条 400 token 的条目；用户消息落在 e0、e6、e12、e18，形成 4 轮。 */
function turns(): MessageSpec[] {
	const specs: MessageSpec[] = [];
	for (let index = 0; index < 24; index += 1) {
		const turnStart = index % 6 === 0;
		specs.push({
			id: `e${index}`,
			role: turnStart ? "user" : "assistant",
			tokens: 400,
		});
	}
	return specs;
}

/** 同上，但 e20 换成 900 token 的工具输出，用来逼出 context_edit。 */
function turnsWithBigTool(): MessageSpec[] {
	const specs = turns();
	specs[20] = { id: "e20", role: "tool", tokens: 900 };
	return specs;
}

const BASE_CONFIG = {
	hotZone: { minTokens: 500, minTurns: 2, maxTokens: 64_000 },
	summarizer: { models: ["fake/model"], retries: 0 },
};

const EDIT_CONFIG = {
	hotZone: {
		minTokens: 500,
		minTurns: 2,
		maxTokens: 2_000,
		toolOutputOffloadTokens: 800,
	},
	summarizer: { models: ["fake/model"], retries: 0 },
};

function reply(text = REPLY) {
	return { text, provider: "fake", model: "model", usage: USAGE };
}

describe("concurrent prewarm", () => {
	it("records the compaction's own usage when a prewarm reply lands afterwards", async () => {
		const dir = await tempAgentDir({
			...BASE_CONFIG,
			prewarm: { phaseMinTokens: 1_000_000 },
		});
		const specs = turns();
		// e21 是 9000 token 的工具输出：turn_end 会为它拉起一次预热请求。
		specs[21] = { id: "e21", role: "tool", tokens: 9_000 };
		const prewarm = deferred();
		const git = deferred();
		let gitCalled = false;
		const asked: string[] = [];
		const host = fakeHost({
			branch: branchOf(specs),
			usage: { tokens: 130_000, contextWindow: 200_000 },
			cwd: "/work",
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, _prompt) => {
				asked.push("x");
				if (asked.length === 1) {
					await prewarm.wait;
					return {
						text: REPLY,
						provider: "prewarm-provider",
						model: "prewarm-model",
						usage: { ...USAGE, totalTokens: 999 },
					};
				}
				return {
					text: REPLY,
					provider: "compact-provider",
					model: "compact-model",
					usage: { ...USAGE, totalTokens: 111 },
				};
			},
			gitStatus: async () => {
				gitCalled = true;
				await git.wait;
				return undefined;
			},
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(() => asked.length === 1);

		const settling = host.fire("agent_before_settle", {
			outcome: "completed",
		});
		await waitFor(() => gitCalled);

		// 压缩的回复已经落地，此刻放行预热：它的回复不该记到压缩头上。
		prewarm.release();
		await tick();
		await tick();
		git.release();
		const result = await settling;

		expect(result[0]).toBeDefined();
		expect(host.usageRecords).toHaveLength(1);
		expect(host.usageRecords[0]?.provider).toBe("compact-provider");
		expect(host.usageRecords[0]?.model).toBe("compact-model");
		expect(host.usageRecords[0]?.usage.totalTokens).toBe(111);
	});
});

describe("prewarm landing between chunks", () => {
	it("keeps every chunk of the compaction in its own usage record", async () => {
		const dir = await tempAgentDir({
			hotZone: { minTokens: 500, minTurns: 2 },
			prewarm: { phaseMinTokens: 1_000_000 },
			summarizer: {
				models: ["fake/model"],
				retries: 0,
				chunkMaxTokens: 2_000,
			},
		});
		// e23 是 9000 token 的工具输出：turn_end 会为它拉起一次预热请求。
		const specs = turns();
		specs[23] = { id: "e23", role: "tool", tokens: 9_000 };
		const prewarmGate = deferred();
		const chunkGate = deferred();
		let prewarmAsked = false;
		let chunks = 0;
		const host = fakeHost({
			branch: branchOf(specs),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => {
				if (!prewarmAsked) {
					prewarmAsked = true;
					await prewarmGate.wait;
					return {
						text: REPLY,
						provider: "prewarm-provider",
						model: "prewarm-model",
						usage: { ...USAGE, totalTokens: 999 },
					};
				}
				chunks += 1;
				if (chunks === 2) await chunkGate.wait;
				return {
					text: REPLY,
					provider: "compact-provider",
					model: "compact-model",
					usage: { ...USAGE, totalTokens: 111 },
				};
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });
		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(() => prewarmAsked);

		const settling = host.fire("agent_before_settle", {
			outcome: "completed",
		});
		// 第二块挂起，此刻放行预热：它的回复落在两块之间。
		await waitFor(() => chunks === 2);
		prewarmGate.release();
		await tick();
		chunkGate.release();
		const result = await settling;

		expect(result[0]).toBeDefined();
		expect(chunks).toBe(3);
		expect(host.usageRecords).toHaveLength(1);
		expect(host.usageRecords[0]?.provider).toBe("compact-provider");
		expect(host.usageRecords[0]?.usage.totalTokens).toBe(333);
	});
});

describe("agent_before_settle draft", () => {
	it("submits one compaction draft with the cut, facts, page paths and git snapshot", async () => {
		const dir = await tempAgentDir(BASE_CONFIG);
		const asked: string[] = [];
		const gitCalls: string[] = [];
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: 130_000, contextWindow: 200_000 },
			cwd: "/work",
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				asked.push(prompt);
				return reply();
			},
			gitStatus: async (cwd) => {
				gitCalls.push(cwd);
				return " M src/compaction/draft.ts";
			},
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		const results = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const result = results[0] as {
			entries: { type: string }[];
			continue?: boolean;
		};
		const compaction = result.entries.find(
			(entry) => entry.type === "compaction",
		) as unknown as {
			summary: string;
			firstKeptEntryId: string;
			details: { directory: string; pages: ArchivedPage[] };
		};

		expect(result.entries).toHaveLength(1);
		expect(compaction.firstKeptEntryId).toBe("e12");
		expect(compaction.summary).toContain(
			"Archived session history; raw pages are on disk.",
		);
		expect(compaction.summary).toContain("exit code: 1");
		expect(compaction.summary).toContain("## Git status");
		expect(compaction.summary).toContain("M src/compaction/draft.ts");
		// 候选 e0..e11 跨两轮（e0、e6）：一页一轮，不再是 12 张单条页。
		expect(compaction.details.pages).toHaveLength(2);
		expect(compaction.details.pages.map((page) => page.kind)).toEqual([
			"turn",
			"turn",
		]);
		for (const page of compaction.details.pages) {
			expect(existsSync(page.path)).toBe(true);
		}
		expect(compaction.summary).toContain("## Pages");
		expect(compaction.summary).toContain(
			`Pages directory: ${compaction.details.directory}`,
		);
		expect(compaction.summary).toContain(
			compaction.details.pages[0]?.path ?? "missing",
		);
		expect(gitCalls).toEqual(["/work"]);
		expect(result.continue).toBeUndefined();
		expect(Object.keys(result)).toEqual(["entries"]);
		expect(Object.keys(compaction).sort()).toEqual([
			"details",
			"firstKeptEntryId",
			"summary",
			"type",
		]);
		expect(asked).toHaveLength(1);
		expect(host.branch).toHaveLength(24);
	});

	it("replaces an oversized hot-zone tool output with its summary and cold page", async () => {
		const dir = await tempAgentDir(EDIT_CONFIG);
		const host = fakeHost({
			branch: branchOf(turnsWithBigTool()),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => reply(),
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		const results = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const result = results[0] as {
			entries: { type: string; targetId?: string }[];
		};
		const edit = result.entries.find(
			(entry) => entry.type === "context_edit",
		) as unknown as {
			targetId: string;
			replacement: { content: { type: string; text: string }[] };
		};
		const compaction = result.entries.find(
			(entry) => entry.type === "compaction",
		) as unknown as {
			summary: string;
			firstKeptEntryId: string;
			details: { directory: string; pages: ArchivedPage[] };
		};

		expect(result.entries.map((entry) => entry.type)).toEqual([
			"context_edit",
			"compaction",
		]);
		expect(edit.targetId).toBe("e20");
		expect(edit.replacement.content[0]?.text).toContain("Raw output: ");
		expect(compaction.firstKeptEntryId).toBe("e19");
		// 候选 e0..e18 跨四轮，加一条 e20 的条页：轮页进指针，条页只给 context_edit。
		const kinds = compaction.details.pages.map((page) => page.kind);
		expect(kinds).toEqual(["turn", "turn", "turn", "turn", "entry"]);
		const entryPage = compaction.details.pages.at(-1);
		expect(entryPage?.entryIds).toEqual(["e20"]);
		expect(
			edit.replacement.content[0]?.text.includes(entryPage?.path ?? "missing"),
		).toBe(true);
		expect(compaction.summary).not.toContain(entryPage?.path ?? "missing");
	});

	it("adds up the usage of every chunk", async () => {
		const dir = await tempAgentDir({
			hotZone: { minTokens: 500, minTurns: 2 },
			summarizer: { models: ["fake/model"], retries: 0, chunkMaxTokens: 2_000 },
		});
		const asked: string[] = [];
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				asked.push(prompt);
				return reply();
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("agent_before_settle", { outcome: "completed" });

		// 12 条候选、每块 2000 token：3 块，每块回复各记一份用量。
		expect(asked).toHaveLength(3);
		expect(host.usageRecords).toHaveLength(1);
		expect(host.usageRecords[0]?.usage.totalTokens).toBe(480);
		expect(host.usageRecords[0]?.usage.input).toBe(300);
		expect(host.usageRecords[0]?.usage.output).toBe(180);
		expect(host.usageRecords[0]?.usage.cost.total).toBe(0);
	});

	it("writes no page while the compaction is cooling down", async () => {
		const dir = await tempAgentDir(BASE_CONFIG);
		let failing = true;
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => {
				if (failing) throw new Error("backend down");
				return reply();
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("agent_before_settle", { outcome: "completed" });
		const written = await pageFilesOf(dir);
		expect(written.length).toBeGreaterThan(0);

		// 换一条内容不同的分支：若冷却期仍然落页，这里会多出新指纹文件。
		const rewritten = turns();
		rewritten[0] = {
			id: "e0",
			role: "user",
			tokens: 400,
			text: "rewritten on the second branch",
		};
		host.setBranch(branchOf(rewritten));
		failing = false;
		await host.fire("agent_before_settle", { outcome: "completed" });

		expect(await pageFilesOf(dir)).toEqual(written);
	});

	it("records model usage once with pi.appendUsage", async () => {
		const dir = await tempAgentDir(BASE_CONFIG);
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => reply(),
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("agent_before_settle", { outcome: "completed" });

		expect(host.usageRecords).toHaveLength(1);
		expect(host.usageRecords[0]?.kind).toBe("pi-download-more-ram");
		expect(host.usageRecords[0]?.provider).toBe("fake");
		expect(host.usageRecords[0]?.model).toBe("model");
		expect(host.usageRecords[0]?.usage.totalTokens).toBe(160);
	});

	it("asks ctx.modelRegistry for the model without tools or a system prompt", async () => {
		// 思考级别与宿主 API 的选择由 test/extension/model.test.ts 管；这里只锁请求形状。
		const dir = await tempAgentDir(BASE_CONFIG);
		const found: string[] = [];
		const calls: {
			context: Record<string, unknown>;
			options: Record<string, unknown>;
		}[] = [];
		const registry = {
			find(provider: string, modelId: string) {
				found.push(`${provider}/${modelId}`);
				return { provider, id: modelId, name: modelId };
			},
			getAvailable: () => [],
			streamSimple(_model: unknown, context: unknown, options: unknown) {
				calls.push({
					context: context as Record<string, unknown>,
					options: options as Record<string, unknown>,
				});
				return {
					result: async () => ({
						role: "assistant",
						content: [{ type: "text", text: REPLY }],
						usage: USAGE,
						stopReason: "stop",
					}),
				};
			},
		};
		const host = fakeHost({
			branch: branchOf(turns()),
			usage: { tokens: 130_000, contextWindow: 200_000 },
			registry,
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("agent_before_settle", { outcome: "completed" });

		expect(found).toEqual(["fake/model"]);
		expect(Object.keys(calls[0]?.context ?? {})).toEqual(["messages"]);
		expect(calls[0]?.options.signal).toBeInstanceOf(AbortSignal);
		expect(host.usageRecords).toHaveLength(1);
		expect(host.usageRecords[0]?.usage.totalTokens).toBe(160);
	});
});
