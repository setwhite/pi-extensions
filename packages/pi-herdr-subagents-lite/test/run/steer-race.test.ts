import { afterEach, describe, expect, it, vi } from "vitest";
import {
	cleanupRuns,
	type RunOptions,
	setupRun,
	writeResult,
} from "../support/run-env.ts";

afterEach(async () => {
	await cleanupRuns();
});

/** 先跑完一回合并结算，把 run 停在 done：续跑分支从这里开始。 */
async function settledRun(options: RunOptions = {}) {
	const env = setupRun(options);
	const spawned = await env.service.spawn({ id: "alpha", objective: "x" });
	await vi.waitFor(() => expect(env.fake.pendingWaits()).toBe(1));
	await writeResult(spawned.runDir, {
		seq: 1,
		state: "turn_end",
		text: "first answer",
	});
	env.fake.resolveWait("idle");
	await vi.waitFor(() => expect(env.batches).toHaveLength(1));
	return { ...env, spawned };
}

describe("steer race", () => {
	it("waits for the previous pane to close before restarting its watcher", async () => {
		const { service, fake, batches } = setupRun();
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		const release = fake.holdNext("closePane");
		await writeResult(runDir, { seq: 1, state: "turn_end", text: "first" });
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(fake.calls).toContain("closePane"));
		const reviving = service.steer("alpha", "more");
		try {
			expect(service.inspect("alpha")[0]?.status).toBe("done");
		} finally {
			release();
		}
		await reviving;
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));
		await writeResult(runDir, { seq: 2, state: "turn_end", text: "second" });
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(batches).toHaveLength(2));
		service.shutdown();
	});

	it("rejects a second steer while the first one is still reviving the run", async () => {
		const { service, fake, batches } = await settledRun();

		const first = service.steer("alpha", "keep going");
		// 续跑分支在第一个 await 之前就占槽：第二条 steer 必须被挡在门外，而不是再开一个 pane。
		await expect(service.steer("alpha", "other message")).rejects.toMatchObject(
			{ code: "not_ready" },
		);
		await expect(first).resolves.toEqual({ id: "alpha", status: "running" });

		expect(fake.tabs).toHaveLength(2);
		expect(fake.prompts.at(-1)).toContain("keep going");
		expect(fake.prompts.join(" ")).not.toContain("other message");
		expect(batches).toHaveLength(1);
		service.shutdown();
	});

	it("occupies a slot while reviving so a full table cannot be overrun", async () => {
		const { service, fake, batches } = await settledRun({ maxConcurrent: 1 });
		const release = fake.holdNext("getAgent");

		const reviving = service.steer("alpha", "keep going");
		await vi.waitFor(() =>
			expect(service.inspect("alpha")[0]?.status).toBe("starting"),
		);
		await expect(
			service.spawn({ id: "beta", objective: "y" }),
		).rejects.toMatchObject({ code: "max_concurrent" });
		release();

		await expect(reviving).resolves.toEqual({ id: "alpha", status: "running" });
		expect(batches).toHaveLength(1);
		service.shutdown();
	});

	it("closes the reopened pane and drops the message when the run is stopped mid-revive", async () => {
		const { service, fake, batches } = await settledRun();
		const release = fake.holdNext("getAgent");

		const reviving = service.steer("alpha", "one more thing");
		await vi.waitFor(() => expect(fake.tabs).toHaveLength(2));
		await expect(service.stop("alpha")).resolves.toEqual({
			id: "alpha",
			status: "cancelled",
			worktreeCleanup: "not_applicable",
		});
		release();

		await expect(reviving).resolves.toEqual({
			id: "alpha",
			status: "cancelled",
		});
		expect(fake.closedPanes).toEqual(["w1:p1", "w1:p2"]);
		expect(fake.prompts.join(" ")).not.toContain("one more thing");
		expect(batches).toHaveLength(1);
		expect(fake.pendingWaits()).toBe(0);
		service.shutdown();
	});
});
