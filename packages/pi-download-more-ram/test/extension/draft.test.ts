import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import type { ArchivedPage } from "../../src/cold-page/index.ts";
import { createWiring } from "../../src/extension/index.ts";
import { fakeHost } from "./fake-host.ts";
import {
	branchOf,
	compactionEntryOf,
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
		// 预热与压缩各记各的：预热回复落在压缩期间也不改归属。
		expect(host.usageRecords).toHaveLength(2);
		const warm = host.usageRecords.find((record) => record.note === "prewarm");
		const compact = host.usageRecords.find(
			(record) => record.note === undefined,
		);
		expect(warm?.provider).toBe("prewarm-provider");
		expect(warm?.usage.totalTokens).toBe(999);
		expect(compact?.provider).toBe("compact-provider");
		expect(compact?.model).toBe("compact-model");
		expect(compact?.usage.totalTokens).toBe(111);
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
				chunkMaxTokens: 2_400,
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
			// turn_end 时仅放热区 2 轮（含 e23 工具输出），只触发工具预热、不提前封存历史块。
			branch: branchOf(specs.slice(12)),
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

		host.setBranch(branchOf(specs));
		const settling = host.fire("agent_before_settle", {
			outcome: "completed",
		});
		// 第二块挂起，此刻放行预热：它的回复落在压缩并发分块期间。
		await waitFor(() => chunks >= 2);
		prewarmGate.release();
		await tick();
		chunkGate.release();
		const result = await settling;

		expect(result[0]).toBeDefined();
		expect(chunks).toBe(3);
		// 三块压缩合流成一条压缩记录；预热那条单独记，互不吞并。
		const compact = host.usageRecords.find(
			(record) => record.note === undefined,
		);
		expect(compact?.provider).toBe("compact-provider");
		expect(compact?.usage.totalTokens).toBe(333);
		expect(
			host.usageRecords.filter((record) => record.note === "prewarm"),
		).toHaveLength(1);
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
		const slashDir = compaction.details.directory.replaceAll("\\", "/");
		const slashPage = (
			compaction.details.pages[0]?.path ?? "missing"
		).replaceAll("\\", "/");
		expect(compaction.summary).toContain(`Pages directory: \`${slashDir}\``);
		expect(compaction.summary).toContain(`\`${slashPage}\``);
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
		expect(compaction.firstKeptEntryId).toBe("e18");
		// 候选 e0..e17 跨三轮（绝不切碎第 4 轮），加一条 e20 的条页：轮页进指针，条页只给 context_edit。
		const kinds = compaction.details.pages.map((page) => page.kind);
		expect(kinds).toEqual(["turn", "turn", "turn", "entry"]);
		const entryPage = compaction.details.pages.at(-1);
		expect(entryPage?.entryIds).toEqual(["e20"]);
		const slashEntry = (entryPage?.path ?? "missing").replaceAll("\\", "/");
		expect(
			edit.replacement.content[0]?.text.includes(`\`${slashEntry}\``),
		).toBe(true);
		expect(compaction.summary).not.toContain(slashEntry);
	});

	it("adds up the usage of every chunk", async () => {
		const dir = await tempAgentDir({
			hotZone: { minTokens: 500, minTurns: 2 },
			summarizer: { models: ["fake/model"], retries: 0, chunkMaxTokens: 2_400 },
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

		// 2 轮块 Map + 1 次 Reduce = 3 次调用，每次回复各记一份用量。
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
		// 首次失败零孤儿冷页，冷却期后续尝试同样零写盘。
		expect(await pageFilesOf(dir)).toEqual([]);

		// 换一条内容不同的分支：冷却期直接跳过，不得写出任何冷页。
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

		expect(await pageFilesOf(dir)).toEqual([]);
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

	it("skips empty turns, names pure tool turns by toolNames, and writes zero phase-*.md on prewarm", async () => {
		const dir = await tempAgentDir({
			hotZone: { minTokens: 100, minTurns: 1, maxTokens: 64_000 },
			prewarm: { phaseMinTokens: 10, bigToolTokens: 10 },
			summarizer: { models: ["fake/model"], retries: 0 },
		});
		const mk = (id: string, role: string, content: unknown, extra = {}) =>
			({
				type: "message",
				id,
				parentId: null,
				timestamp: "2026-01-01T00:00:00.000Z",
				message: { role, content, timestamp: 0, ...extra },
			}) as unknown as SessionEntry;
		const branch: SessionEntry[] = [
			// Turn 0: 全空轮（纯 thinking 无正文），不得落盘冷页。
			mk("e0", "user", ""),
			mk("e1", "assistant", [{ type: "thinking", thinking: "silent" }]),
			// Turn 1: 纯工具轮（无 prose，仅有 bash 和 read_file toolCall），topic 应为 tool: bash, read_file。
			mk("e2", "user", ""),
			mk("e3", "assistant", [
				{
					type: "toolCall",
					id: "c1",
					name: "bash",
					arguments: { command: "pnpm test" },
				},
				{
					type: "toolCall",
					id: "c2",
					name: "read_file",
					arguments: { path: "src/index.ts" },
				},
			]),
			mk("e4", "toolResult", [{ type: "text", text: "x".repeat(400) }], {
				toolName: "bash",
			}),
			// Turn 2: 热区保留轮。
			mk("e5", "user", "keep this hot turn"),
			mk("e6", "assistant", "sure"),
		];
		const host = fakeHost({
			branch,
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => reply(),
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(async () =>
			(await pageFilesOf(dir)).some((file) => file.endsWith(".summary.json")),
		);
		const prewarmFiles = await pageFilesOf(dir);
		expect(prewarmFiles.some((file) => file.endsWith(".md"))).toBe(false);

		const results = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const result = results[0] as {
			entries: { type: string; details?: { pages: ArchivedPage[] } }[];
		};
		const compaction = result.entries.find(
			(entry) => entry.type === "compaction",
		);
		const allFiles = await pageFilesOf(dir);

		expect(compaction?.details?.pages).toHaveLength(1);
		expect(compaction?.details?.pages[0]?.kind).toBe("turn");
		expect(compaction?.details?.pages[0]?.entryIds).toEqual(["e2", "e3", "e4"]);
		expect(compaction?.details?.pages[0]?.topic).toBe("tool: bash, read_file");
		expect(allFiles.some((file) => /phase-.*\.md$/i.test(file))).toBe(false);
	});
});

/** 生成 count 轮（每轮 6 条 400 token = 2400 token），从 startIndex 开始编号。 */
function numberedTurns(count: number, startIndex = 0): MessageSpec[] {
	const specs: MessageSpec[] = [];
	for (let turn = 0; turn < count; turn += 1) {
		for (let offset = 0; offset < 6; offset += 1) {
			const index = startIndex + turn * 6 + offset;
			specs.push({
				id: `e${index}`,
				role: offset === 0 ? "user" : "assistant",
				tokens: 400,
				text: offset === 0 ? `turn-${turn} marker-e${index}` : `body-e${index}`,
			});
		}
	}
	return specs;
}

describe("AC8 zero-recompute commit, mixed wait, and secondary compaction", () => {
	const SEALED_CONFIG = {
		hotZone: { minTokens: 500, minTurns: 2, maxTokens: 64_000 },
		prewarm: { phaseMinTokens: 2_000, maxConcurrency: 2 },
		summarizer: {
			models: ["fake/model"],
			retries: 0,
			chunkMaxTokens: 3_000,
		},
	};

	it("commits with zero model calls and zero commit usage when all sealed chunks and Reduce are prewarmed", async () => {
		const dir = await tempAgentDir(SEALED_CONFIG);
		const prompts: string[] = [];
		const host = fakeHost({
			branch: branchOf(numberedTurns(4)),
			usage: { tokens: 90_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				prompts.push(prompt);
				const isReduce = prompt.includes("Chunk summaries (chronological):");
				return reply(
					isReduce
						? "facts:\n- prewarmed-reduced-fact\nopen:\n- check rollout"
						: "facts:\n- chunk-map-fact",
				);
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(async () =>
			(await pageFilesOf(dir)).some((file) => file.includes("reduce-merged-")),
		);
		expect(prompts).toHaveLength(3);

		host.setUsage({ tokens: 130_000, contextWindow: 200_000 });
		const results = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const result = results[0] as {
			entries: {
				type: string;
				summary?: string;
				firstKeptEntryId?: string;
			}[];
		};
		const compaction = result.entries.find(
			(entry) => entry.type === "compaction",
		);

		expect(prompts).toHaveLength(3);
		// 预热 3 次调用各记一条；全命中提交不再新增，合计仍是 3 条。
		expect(host.usageRecords).toHaveLength(3);
		expect(host.usageRecords.map((record) => record.note)).toEqual([
			"prewarm",
			"prewarm",
			"prewarm",
		]);
		expect(compaction?.firstKeptEntryId).toBe("e12");
		expect(compaction?.summary).toContain("prewarmed-reduced-fact");
		expect(compaction?.summary).toContain("check rollout");
	});

	it("aligns automatic cut to the last sealed chunk and keeps unsealed remainder in hot zone", async () => {
		const dir = await tempAgentDir({
			hotZone: { minTokens: 500, minTurns: 2, maxTokens: 10_000 },
			prewarm: { phaseMinTokens: 2_000, maxConcurrency: 2 },
			summarizer: {
				models: ["fake/model"],
				retries: 0,
				chunkMaxTokens: 3_000,
			},
		});
		// Turn 0 (2400) 与 Turn 1 (2400) 封块；Turn 2 (600) 是未封存零头；Turn 3、4 (各 800) 在热区。
		// 零头 + 热区 = 2200 <= 10000，自动切点须对齐到最后封存块末尾（e12），Turn 2 留在热区。
		const specs: MessageSpec[] = [
			...numberedTurns(2),
			{ id: "e12", role: "user", tokens: 300, text: "remainder turn" },
			{ id: "e13", role: "assistant", tokens: 300, text: "remainder reply" },
			{ id: "e14", role: "user", tokens: 400, text: "hot turn 1" },
			{ id: "e15", role: "assistant", tokens: 400, text: "hot reply 1" },
			{ id: "e16", role: "user", tokens: 400, text: "hot turn 2" },
			{ id: "e17", role: "assistant", tokens: 400, text: "hot reply 2" },
		];
		const prompts: string[] = [];
		const host = fakeHost({
			branch: branchOf(specs),
			usage: { tokens: 90_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				prompts.push(prompt);
				return reply("facts:\n- sealed-only-fact");
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(async () =>
			(await pageFilesOf(dir)).some((file) => file.includes("reduce-merged-")),
		);
		expect(prompts).toHaveLength(3);

		host.setUsage({ tokens: 130_000, contextWindow: 200_000 });
		const results = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const compaction = (
			results[0] as { entries: { type: string; firstKeptEntryId?: string }[] }
		).entries.find((entry) => entry.type === "compaction");

		expect(compaction?.firstKeptEntryId).toBe("e12");
		expect(prompts).toHaveLength(3);
		expect(host.usageRecords).toHaveLength(3);
	});

	it("waits on in-flight pending chunks without resending and computes only missing chunks concurrently", async () => {
		const dir = await tempAgentDir(SEALED_CONFIG);
		const chunk1Gate = deferred();
		const missingGate = deferred();
		const counts = { c0: 0, c1: 0, c2: 0, c3: 0, reduce: 0 };
		let missingInFlight = 0;
		let maxMissingInFlight = 0;
		const host = fakeHost({
			branch: branchOf(numberedTurns(4)),
			usage: { tokens: 90_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				if (prompt.includes("Chunk summaries (chronological):")) {
					if (prompt.includes("Chunk 4:")) counts.reduce += 1;
					return reply("facts:\n- merged-all-four-chunks");
				}
				if (prompt.includes("marker-e0")) {
					counts.c0 += 1;
					return reply("facts:\n- fact-from-chunk-0");
				}
				if (prompt.includes("marker-e6")) {
					counts.c1 += 1;
					await chunk1Gate.wait;
					return reply("facts:\n- fact-from-chunk-1");
				}
				if (prompt.includes("marker-e12")) counts.c2 += 1;
				if (prompt.includes("marker-e18")) counts.c3 += 1;
				missingInFlight += 1;
				maxMissingInFlight = Math.max(maxMissingInFlight, missingInFlight);
				await missingGate.wait;
				missingInFlight -= 1;
				return reply("facts:\n- fact-from-missing");
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		// 预热 Turn 0 (ready) 与 Turn 1 (卡在 pending)。
		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(() => counts.c0 === 1 && counts.c1 === 1);
		await waitFor(async () =>
			(await pageFilesOf(dir)).some((file) => file.includes("chunk-e0-")),
		);

		// 分支增长到 6 轮：热区移至 Turn 4..5，新增 2 个未缓存封存块 Turn 2 (e12) 与 Turn 3 (e18)。
		host.setBranch(branchOf(numberedTurns(6)));
		host.setUsage({ tokens: 130_000, contextWindow: 200_000 });
		const settling = host.fire("agent_before_settle", { outcome: "completed" });
		await tick();

		// 放行在途块 chunk 1，随后等缺失块 c2 与 c3 并发拉起再一起放行。
		chunk1Gate.release();
		await waitFor(() => missingInFlight === 2);
		missingGate.release();
		const results = await settling;
		const compaction = (
			results[0] as { entries: { type: string; summary?: string }[] }
		).entries.find((entry) => entry.type === "compaction");

		expect(counts).toEqual({ c0: 1, c1: 1, c2: 1, c3: 1, reduce: 1 });
		expect(maxMissingInFlight).toBe(2);
		// 本次提交实际发了 c2 + c3 + reduce 共 3 次模型调用；c0、c1 只按预热各记一次。
		const commitRecords = host.usageRecords.filter(
			(record) => record.note === undefined,
		);
		expect(commitRecords).toHaveLength(1);
		expect(commitRecords[0]?.usage.totalTokens).toBe(3 * USAGE.totalTokens);
		// 预热侧：c0、c1 与它们的两块合流各记一条；提交侧另记一条 4 块合流。
		expect(
			host.usageRecords.filter((record) => record.note === "prewarm"),
		).toHaveLength(3);
		expect(compaction?.summary).toContain("merged-all-four-chunks");
	});

	it("passes stripped first compaction summary into the second compaction Reduce", async () => {
		const dir = await tempAgentDir(SEALED_CONFIG);
		const reducePrompts: string[] = [];
		let generation = 1;
		const host = fakeHost({
			branch: branchOf(numberedTurns(4)),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				if (prompt.includes("Chunk summaries (chronological):")) {
					reducePrompts.push(prompt);
					return reply(
						generation === 1
							? "facts:\n- first-gen-core-fact\nopen:\n- pending-migration"
							: "facts:\n- first-gen-core-fact\n- second-gen-fact",
					);
				}
				return reply(`facts:\n- gen-${generation}-chunk-fact`);
			},
			gitStatus: async () => " M src/extension/commit.ts",
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		// 第一次压缩：产出带 ## Pages 与 ## Git status 的摘要。
		const first = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const compaction1 = (
			first[0] as {
				entries: { type: string; summary: string; firstKeptEntryId: string }[];
			}
		).entries.find((entry) => entry.type === "compaction");
		expect(compaction1?.summary).toContain("first-gen-core-fact");
		expect(compaction1?.summary).toContain("## Pages");
		expect(compaction1?.summary).toContain("## Git status");

		// 模拟宿主落盘 compaction1 后继续追加 2 轮（e24..e35），触发第二次压缩。
		generation = 2;
		const secondBranch = [
			...branchOf(numberedTurns(4)),
			compactionEntryOf(
				"c1",
				compaction1?.firstKeptEntryId ?? "e12",
				compaction1?.summary ?? "",
			),
			...branchOf(numberedTurns(2, 24)),
		];
		host.setBranch(secondBranch);
		const second = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const compaction2 = (
			second[0] as { entries: { type: string; summary: string }[] }
		).entries.find((entry) => entry.type === "compaction");

		expect(reducePrompts).toHaveLength(2);
		expect(reducePrompts[1]).toContain("Previous summary:");
		expect(reducePrompts[1]).toContain("first-gen-core-fact");
		expect(reducePrompts[1]).toContain("pending-migration");
		expect(reducePrompts[1]).not.toContain("## Pages");
		expect(reducePrompts[1]).not.toContain("## Git status");
		expect(compaction2?.summary).toContain("first-gen-core-fact");
		expect(compaction2?.summary).toContain("second-gen-fact");
	});

	it("does not duplicate Map requests when agent_before_settle fires immediately after turn_end", async () => {
		const dir = await tempAgentDir(SEALED_CONFIG);
		const mapCalls: string[] = [];
		let reduceCalls = 0;
		const host = fakeHost({
			branch: branchOf(numberedTurns(4)),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				await new Promise((resolve) => setTimeout(resolve, 15));
				if (prompt.includes("Chunk summaries (chronological):")) {
					reduceCalls += 1;
					return reply("facts:\n- reduced-once");
				}
				if (prompt.includes("marker-e0")) mapCalls.push("chunk-0");
				else if (prompt.includes("marker-e6")) mapCalls.push("chunk-1");
				else mapCalls.push("other");
				return reply("facts:\n- mapped-once");
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 3 });
		const settled = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(settled[0]).toBeDefined();
		expect(mapCalls.sort()).toEqual(["chunk-0", "chunk-1"]);
		expect(reduceCalls).toBe(1);
	});

	it("blocks unconfigured auto and manual compaction even when chunk caches exist on disk", async () => {
		const dir = await tempAgentDir(SEALED_CONFIG);
		const branch = branchOf(numberedTurns(4));
		const host = fakeHost({
			branch,
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				if (prompt.includes("Chunk summaries (chronological):")) {
					throw new Error("skip reduce cache");
				}
				return reply("facts:\n- cached-chunk-fact");
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });
		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(
			async () =>
				(await pageFilesOf(dir)).filter((file) => file.includes("chunk-"))
					.length === 2,
		);
		// 删掉任何可能存在的 reduce 缓存并切到 models: []，模拟磁盘残留块缓存 + 未配模型。
		const beforePages = (await pageFilesOf(dir)).filter((file) =>
			file.endsWith(".md"),
		);
		expect(beforePages).toEqual([]);
		await writeFile(
			join(dir, "pi-download-more-ram", "config.json"),
			JSON.stringify({
				...SEALED_CONFIG,
				summarizer: {
					...SEALED_CONFIG.summarizer,
					phaseMode: "llm",
					models: [],
				},
			}),
			"utf8",
		);
		await host.fire("session_start", { reason: "reload" });

		const auto1 = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const auto2 = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const manual = await host.fire("session_before_compact", {
			reason: "manual",
			customInstructions: "focus on auth",
			preparation: { tokensBefore: 130_000 },
			signal: new AbortController().signal,
		});

		expect(auto1[0]).toBeUndefined();
		expect(auto2[0]).toBeUndefined();
		expect(manual[0]).toBeUndefined();
		// 自动只提醒一次，手动必复一次 -> 共 2 条提醒。
		expect(host.notifications).toHaveLength(2);
		expect(
			(await pageFilesOf(dir)).filter((file) => file.endsWith(".md")),
		).toEqual([]);
	});

	it("blocks automatic compaction during circuit_open when chunks hit cache but Reduce is uncached", async () => {
		const dir = await tempAgentDir({
			...SEALED_CONFIG,
			summarizer: {
				...SEALED_CONFIG.summarizer,
				maxConsecutiveFailures: 1,
			},
		});
		let mapShouldFail = true;
		const branchA = branchOf(
			numberedTurns(4).map((spec, index) =>
				index === 0 ? { ...spec, text: "branch-A-fail" } : spec,
			),
		);
		const branchB = branchOf(numberedTurns(4));
		const host = fakeHost({
			branch: branchA,
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				if (prompt.includes("Chunk summaries (chronological):")) {
					throw new Error("reduce unavailable");
				}
				if (mapShouldFail) throw new Error("map down");
				return reply("facts:\n- prewarmed-chunk-fact");
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		// 一次正式压缩失败 -> 正式 summarizer 进入 circuit_open。
		const failed = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		expect(failed[0]).toBeUndefined();
		expect(
			(await pageFilesOf(dir)).filter((file) => file.endsWith(".md")),
		).toEqual([]);

		// 切到另一分支，由独立 warmSummarizer 预热两块（Reduce 失败不写缓存）。
		mapShouldFail = false;
		host.setBranch(branchB);
		await host.fire("turn_end", { turnIndex: 1 });
		await waitFor(
			async () =>
				(await pageFilesOf(dir)).filter((file) => file.includes("chunk-"))
					.length === 2,
		);
		await tick();
		await tick();

		const blocked = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const filesAfter = await pageFilesOf(dir);

		expect(blocked[0]).toBeUndefined();
		expect(filesAfter.filter((file) => file.endsWith(".md"))).toEqual([]);
		expect(
			filesAfter.filter((file) => file.includes("reduce-merged-")),
		).toEqual([]);
	});

	it("does not cache fallback Reduce output under phaseMode llm when Reduce LLM fails", async () => {
		const dir = await tempAgentDir(SEALED_CONFIG);
		const host = fakeHost({
			branch: branchOf(numberedTurns(4)),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				if (prompt.includes("Chunk summaries (chronological):")) {
					return reply("not parseable empty");
				}
				return reply("facts:\n- chunk-fact-ok");
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		const settled = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const files = await pageFilesOf(dir);

		expect(settled[0]).toBeDefined();
		expect(files.filter((file) => file.includes("reduce-merged-"))).toEqual([]);
	});

	it("writes zero orphan cold pages when manual compaction is aborted mid-flight", async () => {
		const dir = await tempAgentDir(SEALED_CONFIG);
		const controller = new AbortController();
		const host = fakeHost({
			branch: branchOf(numberedTurns(4)),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, _prompt, signal) => {
				controller.abort();
				return new Promise((_resolve, reject) => {
					if (signal.aborted) reject(new Error("aborted"));
				});
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		const result = await host.fire("session_before_compact", {
			reason: "manual",
			preparation: { tokensBefore: 130_000 },
			signal: controller.signal,
		});

		expect(result[0]).toBeUndefined();
		expect(
			(await pageFilesOf(dir)).filter((file) => file.endsWith(".md")),
		).toEqual([]);
	});

	it("writes zero orphan cold pages when chunk 3 fails during missing-chunk computation", async () => {
		const dir = await tempAgentDir(SEALED_CONFIG);
		const host = fakeHost({
			branch: branchOf(numberedTurns(6)),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				if (prompt.includes("marker-e12")) {
					throw new Error("chunk 3 backend failure");
				}
				return reply("facts:\n- chunk-ok");
			},
			gitStatus: async () => undefined,
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		const settled = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(settled[0]).toBeUndefined();
		expect(
			(await pageFilesOf(dir)).filter((file) => file.endsWith(".md")),
		).toEqual([]);
	});
});
