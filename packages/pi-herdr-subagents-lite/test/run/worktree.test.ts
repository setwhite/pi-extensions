import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createPiChild } from "../../src/extension/pi-child.ts";
import { HerdrError } from "../../src/herdr/index.ts";
import { createRunService } from "../../src/run/index.ts";
import { type FakeClient, fakeClient } from "../support/fake-client.ts";

const CWD = "/work/repo";
/** 记录的 cwd 过一遍 resolve：Windows 上 "/work/repo" 会变成本地盘符路径。 */
const RESOLVED_CWD = resolve(CWD);

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) {
		rmSync(root, { recursive: true, force: true });
	}
});

const gone = (): HerdrError =>
	new HerdrError("workspace_not_found", "workspace w9 not found");

interface WorktreeEnv {
	service: ReturnType<typeof createRunService>;
	fake: FakeClient;
	problems: string[];
	/** 兜底清磁盘的调用记录：默认实现换成替身，不真跑 git。 */
	removedFromDisk: Array<[string, string]>;
	/** 让替身失败，验证 failed 回报。 */
	failDisk: { value: boolean };
}

/** run-env 的 setupRun 没有这个注入点，兜底用例自带一套装配。 */
function setupWorktreeRun(): WorktreeEnv {
	const root = mkdtempSync(join(tmpdir(), "pi-herdr-worktree-"));
	roots.push(root);
	const fake = fakeClient();
	const problems: string[] = [];
	const removedFromDisk: Array<[string, string]> = [];
	const failDisk = { value: false };
	const service = createRunService({
		client: fake.client,
		child: createPiChild(),
		runsDir: join(root, "runs"),
		sessionsDir: join(root, "sessions"),
		maxConcurrent: 4,
		excludeTools: ["ask"],
		summaryMaxChars: 40,
		aggregateWindowMs: 0,
		interruptGraceMs: 50,
		stallWarnMs: 0,
		emptyResultGraceMs: 120,
		onProblem: (message) => problems.push(message),
		removeWorktreeDir: async (cwd, path) => {
			removedFromDisk.push([cwd, path]);
			if (failDisk.value) {
				throw new Error("git worktree remove failed");
			}
		},
	});
	return { service, fake, problems, removedFromDisk, failDisk };
}

async function spawnWorktree(env: WorktreeEnv): Promise<void> {
	await env.service.spawn({
		id: "alpha",
		objective: "x",
		cwd: CWD,
		worktree: true,
	});
}

describe("worktree cleanup fallback", () => {
	it("falls back to the disk checkout when the workspace is already gone", async () => {
		const env = setupWorktreeRun();
		await spawnWorktree(env);
		env.fake.failNext("removeWorktree", gone());

		const result = await env.service.stop("alpha", { removeWorktree: true });

		expect(result.worktreeCleanup).toBe("removed");
		expect(env.removedFromDisk).toEqual([[RESOLVED_CWD, "/tmp/wt"]]);
		// 兜底也要关 pane：删失败不等于 pane 留在侧边栏。
		expect(env.fake.closedPanes).toContain("w9:p2");
		expect(env.problems).toEqual([]);
		expect(env.service.inspect("alpha")[0]?.worktree).toBeUndefined();
		// 已经删掉了，再 stop 一次不再碰客户端也不再碰盘。
		await expect(
			env.service.stop("alpha", { removeWorktree: true }),
		).resolves.toMatchObject({ worktreeCleanup: "removed" });
		expect(env.removedFromDisk).toHaveLength(1);
		env.service.shutdown();
	});

	it("reports a failed fallback and keeps the worktree", async () => {
		const env = setupWorktreeRun();
		await spawnWorktree(env);
		env.fake.failNext("removeWorktree", gone());
		env.failDisk.value = true;

		await expect(
			env.service.stop("alpha", { removeWorktree: true }),
		).resolves.toMatchObject({ worktreeCleanup: "failed" });

		expect(env.problems.join("\n")).toContain("worktree cleanup failed");
		expect(env.service.inspect("alpha")[0]?.worktree).toBe("/tmp/wt");
		expect(env.fake.closedPanes).toContain("w9:p2");
		env.service.shutdown();
	});

	it("rolls back the worktree before closing its pane", async () => {
		const env = setupWorktreeRun();
		env.fake.failNext("startAgent", new Error("agent_not_ready"));

		const failure = await env.service
			.spawn({ id: "alpha", objective: "x", cwd: CWD, worktree: true })
			.catch((error: Error) => error);

		expect(failure).toMatchObject({ code: "spawn_failed" });
		expect(env.fake.calls.indexOf("removeWorktree")).toBeLessThan(
			env.fake.calls.lastIndexOf("closePane"),
		);
		expect(env.fake.closedPanes).toEqual(["w9:p1", "w9:p2"]);
		expect(env.service.inspect("alpha")).toEqual([]);
		env.service.shutdown();
	});

	it("rolls back from the disk checkout when the workspace is already gone", async () => {
		const env = setupWorktreeRun();
		env.fake.failNext("startAgent", new Error("agent_not_ready"));
		env.fake.failNext("removeWorktree", gone());

		await expect(
			env.service.spawn({
				id: "alpha",
				objective: "x",
				cwd: CWD,
				worktree: true,
			}),
		).rejects.toMatchObject({ code: "spawn_failed" });

		expect(env.removedFromDisk).toEqual([[RESOLVED_CWD, "/tmp/wt"]]);
		expect(env.fake.closedPanes).toEqual(["w9:p1", "w9:p2"]);
		expect(env.service.inspect("alpha")).toEqual([]);
		env.service.shutdown();
	});
});
