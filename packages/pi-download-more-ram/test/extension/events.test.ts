import {
	mkdir,
	mkdtemp,
	readdir,
	rm,
	stat,
	utimes,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import type { HostRegistrar } from "../../src/extension/host.ts";
import { createWiring } from "../../src/extension/index.ts";
import { fakeHost } from "./fake-host.ts";
import { branchOf, waitFor } from "./fixture.ts";

const DAY = 86_400_000;
const temps: string[] = [];

async function tempAgentDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "pi-ram-events-"));
	temps.push(dir);
	await mkdir(join(dir, "pi-download-more-ram"), { recursive: true });
	return dir;
}

async function writeConfig(dir: string, body: unknown): Promise<void> {
	await writeFile(
		join(dir, "pi-download-more-ram", "config.json"),
		JSON.stringify(body),
		"utf8",
	);
}

/** pages/<session>/ 下的文件名，用来断言落盘与 abort 后不落盘。 */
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

const USAGE = {
	input: 1,
	output: 1,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 2,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

/** 大工具输出：9000 token，过 prewarm.bigToolTokens。 */
const BIG_TOOL = [{ id: "e2", role: "tool" as const, tokens: 9_000 }];

afterEach(async () => {
	for (const dir of temps.splice(0))
		await rm(dir, { recursive: true, force: true });
});

describe("host surface", () => {
	it("declares exactly the pi 1.8.0 API it calls", () => {
		type Surface = Pick<ExtensionAPI, "on" | "registerCommand" | "appendUsage">;
		const sameSurface: Surface extends HostRegistrar ? true : false = true;

		expect(sameSurface).toBe(true);
	});
});

describe("session_start", () => {
	it("reports an invalid config without crashing the host", async () => {
		const dir = await tempAgentDir();
		await writeConfig(dir, { sumarizer: { models: [] } });
		const host = fakeHost();
		createWiring({ env: { PI_CODING_AGENT_DIR: dir } })(host.host);

		await host.fire("session_start", { reason: "startup" });

		expect(host.notifications).toHaveLength(1);
		expect(host.notifications[0]?.message).toContain("config.json");
		expect(host.notifications[0]?.type).toBe("error");
	});

	it("prunes expired cold pages once", async () => {
		const dir = await tempAgentDir();
		const pages = join(dir, "pi-download-more-ram", "pages", "s1");
		await mkdir(pages, { recursive: true });
		const old = join(pages, "e0-0000000000000000.md");
		await writeFile(old, "old page", "utf8");
		const stale = (Date.now() - 40 * DAY) / 1000;
		await utimes(old, stale, stale);
		const host = fakeHost();
		createWiring({ env: { PI_CODING_AGENT_DIR: dir } })(host.host);

		await host.fire("session_start", { reason: "startup" });

		await waitFor(async () => {
			try {
				await stat(old);
				return false;
			} catch {
				return true;
			}
		});
	});
});

describe("turn_end", () => {
	it("writes no session entry and warms a big tool output", async () => {
		const dir = await tempAgentDir();
		await writeConfig(dir, {
			summarizer: { models: ["fake/model"], retries: 0 },
		});
		const asked: string[] = [];
		const host = fakeHost({ branch: branchOf(BIG_TOOL) });
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				asked.push(prompt);
				return {
					text: "topic: build\nfacts:\n- exit code: 1",
					provider: "fake",
					model: "model",
					usage: USAGE,
				};
			},
		})(host.host);
		await host.fire("session_start", { reason: "startup" });
		const before = host.branch.length;

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(async () =>
			(await pageFiles(dir)).some((name) => name.endsWith(".summary.json")),
		);

		expect(host.branch).toHaveLength(before);
		expect(asked).toHaveLength(1);
	});

	it("records one usage entry per prewarm model call and none on reuse", async () => {
		const dir = await tempAgentDir();
		await writeConfig(dir, {
			hotZone: { minTokens: 500, minTurns: 1 },
			summarizer: { models: ["fake/model"], retries: 0 },
			prewarm: { phaseMinTokens: 2_000 },
		});
		// 8 轮 × 800 token：热区留最后 1 轮，封存 5 600 token 切成 2 块 + 1 次合流。
		const specs: { id: string; role: "user" | "assistant"; tokens: number }[] =
			[];
		for (let index = 0; index < 16; index += 1) {
			specs.push({
				id: `e${index}`,
				role: index % 2 === 0 ? "user" : "assistant",
				tokens: 400,
			});
		}
		const host = fakeHost({ branch: branchOf(specs) });
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => ({
				text: "topic: build\nfacts:\n- exit code: 1",
				provider: "fake",
				model: "model",
				usage: USAGE,
			}),
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(() => host.usageRecords.length === 3);

		expect(host.usageRecords.map((record) => record.kind)).toEqual([
			"pi-download-more-ram",
			"pi-download-more-ram",
			"pi-download-more-ram",
		]);
		expect(host.usageRecords.map((record) => record.note)).toEqual([
			"prewarm",
			"prewarm",
			"prewarm",
		]);
		expect(host.usageRecords[0]?.usage.totalTokens).toBe(2);

		// 同一分支再触发一次 turn_end：全命中内存槽位，不得重复记账。
		await host.fire("turn_end", { turnIndex: 1 });
		await new Promise((resolve) => setImmediate(resolve));
		expect(host.usageRecords).toHaveLength(3);
	});

	it("writes no page while the prewarm summarizer is cooling down", async () => {
		const dir = await tempAgentDir();
		await writeConfig(dir, {
			summarizer: { models: ["fake/model"], retries: 0 },
			prewarm: { maxConcurrency: 1 },
		});
		const asked: string[] = [];
		const host = fakeHost({
			branch: branchOf([
				{ id: "e0", role: "user", tokens: 100 },
				{ id: "e1", role: "tool", tokens: 9_000 },
			]),
		});
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => {
				asked.push("x");
				throw new Error("400 MissingSessionID");
			},
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(() => asked.length === 1);
		await waitFor(async () => {
			await host.runCommand("ram-status");
			return /1 failed/.test(host.notifications.at(-1)?.message ?? "");
		});
		expect(await pageFiles(dir)).toEqual([]);

		// 冷却期内新增一条大工具输出：准入判定在落盘之前，一个字节都不写。
		host.setBranch(
			branchOf([
				{ id: "e0", role: "user", tokens: 100 },
				{ id: "e1", role: "tool", tokens: 9_000 },
				{ id: "e2", role: "tool", tokens: 9_000 },
			]),
		);
		await host.fire("turn_end", { turnIndex: 1 });
		// 热区两条大工具输出均落到 failed（热区本身不封块）后再数文件。
		await waitFor(async () => {
			await host.runCommand("ram-status");
			return /2 failed/.test(host.notifications.at(-1)?.message ?? "");
		});

		expect(asked).toHaveLength(1);
		expect(await pageFiles(dir)).toEqual([]);
	});

	it("writes no page while the summarizer has no model", async () => {
		const dir = await tempAgentDir();
		await writeConfig(dir, {});
		const asked: string[] = [];
		const host = fakeHost({ branch: branchOf(BIG_TOOL) });
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async () => {
				asked.push("x");
				throw new Error("must not be called");
			},
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await waitFor(async () => {
			await host.runCommand("ram-status");
			return /[1-9] failed/.test(host.notifications.at(-1)?.message ?? "");
		});

		expect(asked).toHaveLength(0);
		expect(await pageFiles(dir)).toEqual([]);
		// 槽位失败原因就是那条配置提醒：没有日志，状态行是唯一的排障面。
		expect(host.notifications.at(-1)?.message).toContain("summarizer.models");
	});

	it("skips every prewarm task when prewarm is off", async () => {
		const dir = await tempAgentDir();
		await writeConfig(dir, { prewarm: { enabled: false } });
		const asked: string[] = [];
		const host = fakeHost({ branch: branchOf(BIG_TOOL) });
		createWiring({
			env: { PI_CODING_AGENT_DIR: dir },
			ask: async (_ctx, _model, prompt) => {
				asked.push(prompt);
				return {
					text: "topic: build",
					provider: "fake",
					model: "model",
					usage: USAGE,
				};
			},
		})(host.host);
		await host.fire("session_start", { reason: "startup" });

		await host.fire("turn_end", { turnIndex: 0 });
		await new Promise((resolve) => setImmediate(resolve));

		expect(asked).toHaveLength(0);
		expect(await pageFiles(dir)).toEqual([]);
	});
});

describe("agent_before_settle", () => {
	it("reminds once about summarizer.models and writes no page", async () => {
		const dir = await tempAgentDir();
		await writeConfig(dir, { hotZone: { minTokens: 500, minTurns: 1 } });
		const host = fakeHost({
			branch: branchOf([
				{ id: "e0", role: "user", tokens: 400 },
				{ id: "e1", role: "assistant", tokens: 400 },
				{ id: "e2", role: "user", tokens: 400 },
				{ id: "e3", role: "assistant", tokens: 400 },
			]),
			usage: { tokens: 130_000, contextWindow: 200_000 },
		});
		createWiring({ env: { PI_CODING_AGENT_DIR: dir } })(host.host);
		await host.fire("session_start", { reason: "startup" });

		const first = await host.fire("agent_before_settle", {
			outcome: "completed",
		});
		const second = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect([first[0], second[0]]).toEqual([undefined, undefined]);
		expect(host.notifications).toHaveLength(1);
		expect(host.notifications[0]?.message).toContain("summarizer.models");
		// 未配模型在准入判定就挡下：两次 settle 都零落盘、零记账。
		expect(await pageFiles(dir)).toEqual([]);
		expect(host.usageRecords).toHaveLength(0);
	});

	it("drops the result of a commit that was running when the session shut down", async () => {
		const dir = await tempAgentDir();
		await writeConfig(dir, {
			hotZone: { minTokens: 500, minTurns: 1 },
			summarizer: { models: ["fake/model"], retries: 0 },
		});
		let release: (text: string) => void = () => undefined;
		const gated = new Promise<string>((resolve) => {
			release = resolve;
		});
		const signals: AbortSignal[] = [];
		const host = fakeHost({
			branch: branchOf([
				{ id: "e0", role: "user", tokens: 400 },
				{ id: "e1", role: "assistant", tokens: 400 },
				{ id: "e2", role: "user", tokens: 400 },
				{ id: "e3", role: "assistant", tokens: 400 },
			]),
			usage: { tokens: 130_000, contextWindow: 200_000 },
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

		const settling = host.fire("agent_before_settle", { outcome: "completed" });
		await waitFor(() => signals.length === 1);
		await host.fire("session_shutdown", { reason: "quit" });
		release("topic: late\nfacts:\n- too late");

		const results = await settling;

		expect(results[0]).toBeUndefined();
		expect(host.notifications).toHaveLength(0);
		expect(host.usageRecords).toHaveLength(0);
	});
});
