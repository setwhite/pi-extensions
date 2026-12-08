import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createWiring } from "../../src/extension/index.ts";
import { fakeHost } from "../extension/fake-host.ts";
import { branchOf, type MessageSpec, waitFor } from "../extension/fixture.ts";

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
		await waitFor(async () =>
			(await pageFiles(agentDir)).some((name) =>
				name.endsWith(".summary.json"),
			),
		);
		expect(host.branch).toHaveLength(branchBefore);
		// 一个阶段前缀任务加一个超大工具输出任务。
		expect(prompts).toHaveLength(2);

		// 2. 达线：提交 compaction draft 并记账一次。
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
		expect(host.usageRecords).toHaveLength(1);
		expect(
			compaction.details.pages.every((page) => existsSync(page.path)),
		).toBe(true);
		expect(host.branch).toHaveLength(branchBefore);

		// 3. /tree 换分支：现读 getBranch()，旧分支的预热结果不落到新分支。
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

		expect(prompts).toHaveLength(4);
		expect(host.usageRecords).toHaveLength(2);

		// 4. /ram-status：三段状态，零 entry 写入。
		const beforeStatus = host.branch.length;
		await host.runCommand("ram-status");
		const status = host.notifications.at(-1)?.message ?? "";
		expect(status).toMatch(/^watermark:/m);
		expect(status).toMatch(/^prewarm:/m);
		expect(status).toMatch(/^circuit:/m);
		expect(host.branch).toHaveLength(beforeStatus);

		// 5. 手动 /compact <focus>：focus 进摘要提示词。
		host.setUsage({ tokens: 90_000, contextWindow: 200_000 });
		await host.runCommand("ram-status", "只保留测试结论");
		await host.settled();
		const manual = host.compactionResults.at(-1) as {
			compaction?: { summary: string };
		};

		expect(host.compactCalls.at(-1)?.customInstructions).toBe("只保留测试结论");
		expect(prompts.at(-1)).toContain("只保留测试结论");
		expect(manual.compaction?.summary).toContain("exit code: 1");
		expect(summary).toContain("## Pages");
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

			// 预热也是同一座桥：两次后台请求都带 max。等调用登记，不等落盘。
			await host.fire("turn_end", { turnIndex: 0 });
			await waitFor(() => calls.length === 2);

			await host.fire("agent_before_settle", { outcome: "completed" });

			expect(calls).toHaveLength(3);
			expect(calls.map((call) => call.reasoning)).toEqual([
				"max",
				"max",
				"max",
			]);
			expect(host.usageRecords).toHaveLength(1);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});
});
