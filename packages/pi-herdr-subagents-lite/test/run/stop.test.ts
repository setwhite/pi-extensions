import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanupRuns, setupRun, writeResult } from "../support/run-env.ts";

afterEach(async () => {
	await cleanupRuns();
});

describe("stop", () => {
	it("closes independent panes without head-of-line blocking and retries failed closes", async () => {
		let fail = true;
		const { service, fake } = setupRun({
			wrapClient: (client) => ({
				...client,
				async closePane(id) {
					if (id === "w1:p2" && fail) {
						fail = false;
						throw new Error("offline");
					}
					await client.closePane(id);
				},
			}),
		});
		for (const id of ["a", "b", "c"])
			await service.spawn({ id, objective: "x" });
		const release = fake.holdNext("closePane");
		const closing = service.closeChildren();
		try {
			await vi.waitFor(() => expect(fake.closedPanes).toEqual(["w1:p3"]));
		} finally {
			release();
		}
		expect((await closing).failed).toEqual([{ id: "b", reason: "offline" }]);
		expect((await service.closeChildren()).failed).toEqual([]);
		expect(fake.closedPanes).toEqual(["w1:p3", "w1:p1", "w1:p2"]);
		await expect(
			service.spawn({ id: "late", objective: "x" }),
		).rejects.toMatchObject({ code: "cancelled" });
		await expect(service.steer("a", "late")).rejects.toMatchObject({
			code: "cancelled",
		});
	});
	it("closes the pane once and stays idempotent", async () => {
		const { service, fake } = setupRun();
		await service.spawn({ id: "alpha", objective: "x" });

		await expect(service.stop("alpha")).resolves.toEqual({
			id: "alpha",
			status: "cancelled",
			worktreeCleanup: "not_applicable",
		});
		await expect(service.stop("alpha")).resolves.toEqual({
			id: "alpha",
			status: "cancelled",
			worktreeCleanup: "not_applicable",
		});

		expect(fake.closedPanes).toEqual(["w1:p1"]);
		expect(service.inspect("alpha")[0]?.status).toBe("cancelled");
		service.shutdown();
	});

	it("retries closing a cancelled run when the first close fails", async () => {
		let attempts = 0;
		const { service, fake } = setupRun({
			wrapClient: (client) => ({
				...client,
				async closePane(paneId) {
					attempts += 1;
					if (attempts === 1) throw new Error("socket closed");
					await client.closePane(paneId);
				},
			}),
		});
		await service.spawn({ id: "alpha", objective: "x" });

		await service.stop("alpha");
		expect(fake.closedPanes).toEqual([]);
		await service.stop("alpha");
		await service.stop("alpha");

		expect(fake.closedPanes).toEqual(["w1:p1"]);
		service.shutdown();
	});

	it("keeps the worktree unless removal is explicit", async () => {
		const { service, fake } = setupRun();
		await service.spawn({ id: "alpha", objective: "x", worktree: true });

		await expect(service.stop("alpha")).resolves.toEqual({
			id: "alpha",
			status: "cancelled",
			worktreeCleanup: "kept",
		});
		expect(fake.calls).not.toContain("removeWorktree");
		expect(service.inspect("alpha")[0]?.worktree).toBe("/tmp/wt");
		service.shutdown();
	});

	it("removes the worktree before closing the pane when asked", async () => {
		const { service, fake } = setupRun();
		await service.spawn({ id: "alpha", objective: "x", worktree: true });

		const result = await service.stop("alpha", { removeWorktree: true });

		expect(result).toEqual({
			id: "alpha",
			status: "cancelled",
			worktreeCleanup: "removed",
		});
		expect(fake.removedWorktrees).toEqual(["w9"]);
		// 先删 worktree，再关 pane。 关掉 workspace 最后一个 pane 会连 workspace 一起销毁。
		expect(fake.calls.indexOf("removeWorktree")).toBeLessThan(
			fake.calls.lastIndexOf("closePane"),
		);
		expect(service.inspect("alpha")[0]?.worktree).toBeUndefined();

		// 重复清理是幂等的，不会再调一次 removeWorktree。
		await expect(
			service.stop("alpha", { removeWorktree: true }),
		).resolves.toEqual(result);
		expect(fake.removedWorktrees).toEqual(["w9"]);
		service.shutdown();
	});

	it("treats removal on a non-worktree run as a no-op", async () => {
		const { service, fake } = setupRun();
		await service.spawn({ id: "alpha", objective: "x" });

		await expect(
			service.stop("alpha", { removeWorktree: true }),
		).resolves.toEqual({
			id: "alpha",
			status: "cancelled",
			worktreeCleanup: "not_applicable",
		});
		expect(fake.calls).not.toContain("removeWorktree");
		service.shutdown();
	});

	it("reports a failed removal, keeps the worktree, and retries", async () => {
		const { service, fake, problems } = setupRun();
		await service.spawn({ id: "alpha", objective: "x", worktree: true });
		fake.failNext("removeWorktree", new Error("workspace busy"));

		await expect(
			service.stop("alpha", { removeWorktree: true }),
		).resolves.toEqual({
			id: "alpha",
			status: "cancelled",
			worktreeCleanup: "failed",
		});
		expect(service.inspect("alpha")[0]?.worktree).toBe("/tmp/wt");
		expect(problems.join("\n")).toContain("worktree cleanup failed");

		await expect(
			service.stop("alpha", { removeWorktree: true }),
		).resolves.toMatchObject({ worktreeCleanup: "removed" });
		expect(fake.removedWorktrees).toEqual(["w9"]);
		service.shutdown();
	});

	it("closes every child pane on shutdown", async () => {
		const { service, fake } = setupRun();
		await service.spawn({ id: "alpha", objective: "x" });
		await service.spawn({ id: "beta", objective: "y" });

		await expect(service.closeChildren()).resolves.toEqual({ failed: [] });
		expect(fake.closedPanes).toEqual(["w1:p1", "w1:p2"]);
	});

	it("does not deliver queued results while the session shuts down", async () => {
		// 窗口要盖住「结算 -> shutdown」的耗时；等待要超过窗口才能证明定时器被取消。
		const { service, fake, batches } = setupRun({ aggregateWindowMs: 1_000 });
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		await writeResult(runDir, { seq: 1, state: "turn_end", text: "done" });
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(fake.closedPanes).toEqual(["w1:p1"]), {
			interval: 10,
		});
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(batches).toHaveLength(0);

		service.shutdown();
		await new Promise((resolve) => setTimeout(resolve, 1_100));

		expect(batches).toHaveLength(0);
	});

	it("does not deliver queued results when closing children", async () => {
		const { service, fake, batches } = setupRun({ aggregateWindowMs: 1_000 });
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		await writeResult(runDir, { seq: 1, state: "turn_end", text: "done" });
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(fake.closedPanes).toEqual(["w1:p1"]), {
			interval: 10,
		});
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(batches).toHaveLength(0);

		await service.closeChildren();
		await new Promise((resolve) => setTimeout(resolve, 1_100));

		expect(batches).toHaveLength(0);
	});

	it("reports unknown ids", async () => {
		const { service } = setupRun();

		await expect(service.stop("nope")).rejects.toMatchObject({
			code: "unknown_id",
		});
		service.shutdown();
	});
});
