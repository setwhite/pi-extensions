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
	it("reminds the user to configure summarizer.models instead of writing a draft", async () => {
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

		const results = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(results[0]).toBeUndefined();
		expect(host.notifications).toHaveLength(1);
		expect(host.notifications[0]?.message).toContain("summarizer.models");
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
