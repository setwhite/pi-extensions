import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createWiring } from "../../src/extension/index.ts";
import { fakeHost } from "../extension/fake-host.ts";
import {
	branchOf,
	compactionEntryOf,
	deferred,
	type MessageSpec,
	tick,
	waitFor,
} from "../extension/fixture.ts";

/**
 * 真临时目录 + fake pi API 的整链路：低水位零改动、异步预热、达线提交、
 * /tree 换分支、/ram-status 与手动 /compact <focus>。
 */
const USAGE = {
	input: 100,
	output: 60,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 160,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function turnSpecs(): MessageSpec[] {
	const specs: MessageSpec[] = [];
	for (let index = 0; index < 24; index += 1) {
		specs.push({
			id: `e${index}`,
			role: index % 6 === 0 ? "user" : "assistant",
			tokens: 400,
		});
	}
	specs.push({ id: "e24", role: "tool", tokens: 9_000 });
	return specs;
}

async function pageFiles(agentDir: string): Promise<string[]> {
	const pages = join(agentDir, "pi-download-more-ram", "pages");
	const sessions = await readdir(pages).catch(() => [] as string[]);
	const found: string[] = [];
	for (const session of sessions) {
		const names = await readdir(join(pages, session)).catch(
			() => [] as string[],
		);
		found.push(...names.map((name) => join(pages, session, name)));
	}
	return found.sort();
}

const agentDir = await mkdtemp(join(tmpdir(), "pi-ram-e2e-"));

afterAll(async () => {
	await rm(agentDir, { recursive: true, force: true });
});

describe("a whole session", () => {
	it("pages at the line, then follows /tree and the commands", async () => {
		await mkdir(join(agentDir, "pi-download-more-ram"), { recursive: true });
		await writeFile(
			join(agentDir, "pi-download-more-ram", "config.json"),
			JSON.stringify({
				hotZone: { minTokens: 500, minTurns: 2, maxTokens: 64_000 },
				prewarm: { phaseMinTokens: 800 },
				summarizer: { models: ["fake/model"], retries: 0 },
			}),
			"utf8",
		);
		const prompts: string[] = [];
		const host = fakeHost({
			branch: branchOf(turnSpecs()),
			usage: { tokens: 90_000, contextWindow: 200_000 },
			cwd: "/work",
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: agentDir },
			ask: async (_ctx, _model, prompt) => {
				prompts.push(prompt);
				const topic = prompt.includes("Focus:") ? "manual" : "turn";
				return {
					text: `topic: ${topic}\nfacts:\n- exit code: 1`,
					provider: "fake",
					model: "model",
					usage: USAGE,
				};
			},
			gitStatus: async () => " M src/extension/events.ts",
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		// 1. 低水位：turn_end 只预热，不写条目。
		const branchBefore = host.branch.length;
		await host.fire("turn_end", { turnIndex: 0 });
		// 2 个封存块（e0、e6）+ 1 个热区大工具输出（e24）+ 自动 1 次无 focus Reduce = 4 份缓存。
		await waitFor(async () => {
			const files = await pageFiles(agentDir);
			return (
				files.filter((name) => name.endsWith(".summary.json")).length === 4
			);
		});
		expect(host.branch).toHaveLength(branchBefore);
		expect(prompts).toHaveLength(4);

		// 2. 达线：全命中已预热封存块与预热 Reduce -> 提交阶段 0 次模型调用、0 重复记账。
		host.setUsage({ tokens: 130_000, contextWindow: 200_000 });
		const settled = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const result = settled[0] as {
			entries: { type: string; summary?: string }[];
		};
		const compaction = result.entries.find(
			(entry) => entry.type === "compaction",
		) as unknown as {
			summary: string;
			firstKeptEntryId: string;
			details: { directory: string; pages: { path: string }[] };
		};

		expect(compaction.firstKeptEntryId).toBe("e12");
		expect(compaction.summary).toContain("## Git status");
		expect(prompts).toHaveLength(4);
		expect(host.usageRecords).toHaveLength(0);
		expect(
			compaction.details.pages.every((page) => existsSync(page.path)),
		).toBe(true);
		expect(host.branch).toHaveLength(branchBefore);

		// 3. /tree 换分支：只改首块 e0，未变块 e6 复用缓存，仅补算首块 Map + 1 次 Reduce = 2 次调用。
		const rewritten = turnSpecs();
		rewritten[0] = {
			id: "e0",
			role: "user",
			tokens: 400,
			text: "rewritten on the second branch",
		};
		host.setBranch(branchOf(rewritten));
		const again = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const branched = again[0] as {
			entries: { type: string; summary?: string }[];
		};
		const summary =
			branched.entries.find((entry) => entry.type === "compaction")?.summary ??
			"";

		expect(prompts).toHaveLength(6);
		expect(host.usageRecords).toHaveLength(1);
		expect(host.usageRecords[0]?.usage.totalTokens).toBe(2 * USAGE.totalTokens);

		// 4. /ram-status：四行状态，零 entry 写入。
		const beforeStatus = host.branch.length;
		await host.runCommand("ram-status");
		const status = host.notifications.at(-1)?.message ?? "";
		expect(status).toMatch(/^watermark:/m);
		expect(status).toMatch(/^prewarm:/m);
		expect(status).toMatch(/^circuit:/m);
		expect(host.branch).toHaveLength(beforeStatus);

		// 5. 手动 /compact <focus>：复用两块已缓存 Map 摘要，只发 1 次带 focus 的 Reduce 调用。
		host.setUsage({ tokens: 90_000, contextWindow: 200_000 });
		await host.runCommand("ram-status", "只保留测试结论");
		await host.settled();
		const manual = host.compactionResults.at(-1) as {
			compaction?: { summary: string; usage?: { totalTokens: number } };
		};

		expect(host.compactCalls.at(-1)?.customInstructions).toBe("只保留测试结论");
		expect(prompts).toHaveLength(7);
		expect(prompts.at(-1)).toContain("Chunk summaries (chronological):");
		expect(prompts.at(-1)).toContain("只保留测试结论");
		expect(manual.compaction?.summary).toContain("exit code: 1");
		expect(manual.compaction?.usage?.totalTokens).toBe(USAGE.totalTokens);
		expect(summary).toContain("## Pages");
	});

	it("handles mixed pending/missing chunks and carries first summary into secondary compaction", async () => {
		const dir = await mkdtemp(join(tmpdir(), "pi-ram-e2e-ac8-"));
		try {
			await mkdir(join(dir, "pi-download-more-ram"), { recursive: true });
			await writeFile(
				join(dir, "pi-download-more-ram", "config.json"),
				JSON.stringify({
					hotZone: { minTokens: 500, minTurns: 2, maxTokens: 64_000 },
					prewarm: { phaseMinTokens: 2_000, maxConcurrency: 2 },
					summarizer: {
						models: ["fake/model"],
						retries: 0,
						chunkMaxTokens: 3_000,
					},
				}),
				"utf8",
			);
			const makeTurns = (count: number, start = 0): MessageSpec[] => {
				const specs: MessageSpec[] = [];
				for (let t = 0; t < count; t += 1) {
					for (let offset = 0; offset < 6; offset += 1) {
						const idx = start + t * 6 + offset;
						specs.push({
							id: `e${idx}`,
							role: offset === 0 ? "user" : "assistant",
							tokens: 400,
							text: offset === 0 ? `turn-${t} tag-e${idx}` : `detail-e${idx}`,
						});
					}
				}
				return specs;
			};

			const pendingGate = deferred();
			const counts = { e0: 0, e6: 0, e12: 0 };
			const reducePrompts: string[] = [];
			const host = fakeHost({
				branch: branchOf(makeTurns(4)),
				usage: { tokens: 90_000, contextWindow: 200_000 },
				cwd: "/work",
			});
			createWiring({
				env: { PI_CODING_AGENT_DIR: dir },
				ask: async (_ctx, _model, prompt) => {
					if (prompt.includes("Chunk summaries (chronological):")) {
						reducePrompts.push(prompt);
						return {
							text: prompt.includes("Previous summary:")
								? "facts:\n- first-compaction-fact\n- second-compaction-fact"
								: "facts:\n- first-compaction-fact",
							provider: "fake",
							model: "model",
							usage: USAGE,
						};
					}
					if (prompt.includes("tag-e0")) {
						counts.e0 += 1;
						return {
							text: "facts:\n- chunk-e0",
							provider: "fake",
							model: "model",
							usage: USAGE,
						};
					}
					if (prompt.includes("tag-e6")) {
						counts.e6 += 1;
						await pendingGate.wait;
						return {
							text: "facts:\n- chunk-e6",
							provider: "fake",
							model: "model",
							usage: USAGE,
						};
					}
					if (prompt.includes("tag-e12")) counts.e12 += 1;
					return {
						text: "facts:\n- missing-chunk",
						provider: "fake",
						model: "model",
						usage: USAGE,
					};
				},
				gitStatus: async () => " M README.md",
			})(host.host);
			await host.fire("session_start", { reason: "startup" });

			// 预热启动 e0 (ready) 与 e6 (pending)。
			await host.fire("turn_end", { turnIndex: 0 });
			await waitFor(() => counts.e0 === 1 && counts.e6 === 1);
			await waitFor(async () =>
				(await pageFiles(dir)).some((file) => file.includes("chunk-e0-")),
			);

			// 追加 1 轮使 e12 成为缺失封存块，触发首次提交。
			host.setBranch(branchOf(makeTurns(5)));
			host.setUsage({ tokens: 130_000, contextWindow: 200_000 });
			const firstSettling = host.fire("agent_before_settle", {
				outcome: "completed",
			});
			await tick();
			pendingGate.release();
			const first = await firstSettling;
			const compaction1 = (
				first[0] as {
					entries: {
						type: string;
						summary: string;
						firstKeptEntryId: string;
					}[];
				}
			).entries.find((entry) => entry.type === "compaction");

			expect(counts).toEqual({ e0: 1, e6: 1, e12: 1 });
			expect(compaction1?.summary).toContain("first-compaction-fact");

			// 二次压缩：将首次 compaction 落盘并追加 2 轮，断言上代核心事实传入二次 Reduce 且不含旧壳。
			host.setBranch([
				...branchOf(makeTurns(5)),
				compactionEntryOf(
					"c1",
					compaction1?.firstKeptEntryId ?? "e18",
					compaction1?.summary ?? "",
				),
				...branchOf(makeTurns(2, 30)),
			]);
			const second = await host.fire("agent_before_settle", {
				outcome: "completed",
			});
			const compaction2 = (
				second[0] as { entries: { type: string; summary: string }[] }
			).entries.find((entry) => entry.type === "compaction");
			const lastReduce = reducePrompts.at(-1) ?? "";

			expect(lastReduce).toContain("Previous summary:");
			expect(lastReduce).toContain("first-compaction-fact");
			expect(lastReduce).not.toContain("## Pages");
			expect(lastReduce).not.toContain("## Git status");
			expect(compaction2?.summary).toContain("first-compaction-fact");
			expect(compaction2?.summary).toContain("second-compaction-fact");
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

/**
 * 真 registry 替身加真实 askViaRegistry：整条链只把 ctx.modelRegistry 换掉，
 * 断言的是宿主实际收到的 streamSimple options，而不是测试自己注入的 ask。
 */
describe("the background model call", () => {
	it("carries the configured reasoning level on every provider call", async () => {
		const directory = await mkdtemp(join(tmpdir(), "pi-ram-e2e-level-"));
		try {
			await mkdir(join(directory, "pi-download-more-ram"), { recursive: true });
			await writeFile(
				join(directory, "pi-download-more-ram", "config.json"),
				JSON.stringify({
					hotZone: { minTokens: 500, minTurns: 2, maxTokens: 64_000 },
					prewarm: { phaseMinTokens: 800 },
					summarizer: { models: ["fake/model"], retries: 0, reasoning: "max" },
				}),
				"utf8",
			);
			const calls: Record<string, unknown>[] = [];
			const registry = {
				find(provider: string, modelId: string) {
					return { provider, id: modelId, reasoning: true };
				},
				getAvailable: () => [],
				streamSimple(_model: unknown, _context: unknown, options: unknown) {
					calls.push(options as Record<string, unknown>);
					return {
						result: async () => ({
							role: "assistant",
							content: [
								{ type: "text", text: "topic: turn\nfacts:\n- exit code: 1" },
							],
							usage: USAGE,
							stopReason: "stop",
						}),
					};
				},
			};
			const host = fakeHost({
				branch: branchOf(turnSpecs()),
				usage: { tokens: 130_000, contextWindow: 200_000 },
				registry,
			});
			createWiring({
				env: { PI_CODING_AGENT_DIR: directory },
				gitStatus: async () => undefined,
			})(host.host);
			await host.fire("session_start", { reason: "startup" });

			// 预热也是同一座桥：2 个封存块 + 1 个工具 + 1 次 Reduce = 4 次后台请求都带 max。
			await host.fire("turn_end", { turnIndex: 0 });
			await waitFor(() => calls.length === 4);

			// 全命中自动提交：0 次额外模型请求，0 重复记账。
			await host.fire("agent_before_settle", { outcome: "completed" });
			expect(calls).toHaveLength(4);
			expect(host.usageRecords).toHaveLength(0);

			// 手动带 focus 压缩触发第 5 次（Reduce）调用，同样透传 reasoning: "max"。
			await host.runCommand("ram-status", "仅保留测试结论");
			await host.settled();

			expect(calls).toHaveLength(5);
			expect(calls.map((call) => call.reasoning)).toEqual([
				"max",
				"max",
				"max",
				"max",
				"max",
			]);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});
});
