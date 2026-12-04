import { HerdrError } from "pi-herdr-subagents-lite/herdr";
import { listRunMetas, readRunMeta } from "pi-herdr-subagents-lite/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanupCli, cliEnv } from "./support/cli-env.ts";

const CWD = "/work/repo";

afterEach(async () => {
	await cleanupCli();
});

describe("stop", () => {
	it("cancels first, keeps the worktree and lets the old waiter yield", async () => {
		const owner = cliEnv({ cwd: CWD });
		const runA = owner.run([
			"spawn",
			"--id",
			"alpha",
			"--objective",
			"挂着的任务",
			"--worktree",
		]);
		await vi.waitFor(() => expect(owner.fake.pendingWaits()).toBe(1));
		const [meta] = await listRunMetas(owner.runsDir);

		const stopper = cliEnv({ root: owner.root, cwd: CWD });
		expect(await stopper.run(["stop", "alpha"])).toBe(0);

		const stdout = stopper.out.join("\n");
		expect(stdout).toContain("[subagent alpha] cancelled");
		expect(stdout).toContain(`runKey: ${meta?.runKey}`);
		expect(stdout).toContain("worktreeCleanup: kept");
		expect(stopper.fake.removedWorktrees).toEqual([]);
		expect(stopper.fake.closedPanes).toContain(meta?.paneId);
		const stopped = await readRunMeta(meta?.runDir ?? "");
		expect(stopped?.status).toBe("cancelled");
		expect(stopped?.worktreeCleanup).toBe("kept");
		expect(stopped?.generation ?? 0).toBeGreaterThan(meta?.generation ?? 0);

		owner.fake.rejectWait(new HerdrError("agent_not_found", "pane gone"));

		expect(await runA).toBe(0);
		const ownerOut = owner.out.join("\n");
		expect(ownerOut).toContain("[subagent alpha] superseded");
		expect(ownerOut).not.toContain("failed");
		const afterA = await readRunMeta(meta?.runDir ?? "");
		expect(afterA?.status).toBe("cancelled");
	});

	it("removes the worktree only on request and repeats idempotently", async () => {
		const env = cliEnv({ cwd: CWD });
		await env.run([
			"spawn",
			"--id",
			"beta",
			"--objective",
			"用完就删",
			"--worktree",
			"--no-wait",
		]);
		const [meta] = await listRunMetas(env.runsDir);

		expect(await env.run(["stop", "beta", "--remove-worktree"])).toBe(0);
		expect(env.fake.removedWorktrees).toEqual(["w9"]);
		expect(env.out.join("\n")).toContain("worktreeCleanup: removed");
		const stopped = await readRunMeta(meta?.runDir ?? "");
		expect(stopped?.status).toBe("cancelled");
		expect(stopped?.worktreeCleanup).toBe("removed");

		env.out.length = 0;
		expect(await env.run(["stop", "beta"])).toBe(0);
		expect(env.out.join("\n")).toContain("[subagent beta] cancelled");
	});
});
