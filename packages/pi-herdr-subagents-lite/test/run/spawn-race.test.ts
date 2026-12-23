import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanupRuns, setupRun } from "../support/run-env.ts";

afterEach(async () => {
	await cleanupRuns();
});

describe("spawn race", () => {
	it("does not remove a worktree if the session ends during delivery", async () => {
		const { service, fake } = setupRun();
		const release = fake.holdNext("prompt");
		const spawning = service.spawn({
			id: "running",
			objective: "x",
			worktree: true,
		});
		await vi.waitFor(() => expect(fake.calls).toContain("prompt"));
		service.shutdown();
		release();
		await expect(spawning).rejects.toMatchObject({ code: "cancelled" });
		expect(fake.calls).not.toContain("removeWorktree");
		expect(service.inspect("running")[0]?.status).toBe("cancelled");
	});
	it("uses the session directory for implicit and relative child paths", async () => {
		const cwd = resolve("session");
		const { service, fake } = setupRun({ cwd });
		await service.spawn({ id: "one", objective: "x" });
		await service.spawn({ id: "two", objective: "x", cwd: "nested" });
		expect(fake.tabs.map((tab) => tab.cwd)).toEqual([
			cwd,
			resolve(cwd, "nested"),
		]);
		service.shutdown();
	});
	it("rolls back a spawn stopped while the tab is being created", async () => {
		const { service, fake } = setupRun();
		const release = fake.holdNext("createTab");
		const pending = service
			.spawn({ id: "alpha", objective: "x" })
			.catch((error: Error) => error);
		await vi.waitFor(() => expect(fake.calls).toContain("createTab"));

		await expect(service.stop("alpha")).resolves.toEqual({
			id: "alpha",
			status: "cancelled",
			worktreeCleanup: "not_applicable",
		});
		release();

		await expect(pending).resolves.toMatchObject({ code: "cancelled" });
		// 晚一步建出来的 pane 必须关掉，不能留在侧边栏里继续跑。
		expect(fake.closedPanes).toEqual(["w1:p1"]);
		expect(fake.pendingWaits()).toBe(0);
		expect(service.inspect("alpha")).toEqual([]);
		service.shutdown();
	});

	it("rolls back a spawn caught by closeChildren", async () => {
		const { service, fake } = setupRun();
		const release = fake.holdNext("startAgent");
		const pending = service
			.spawn({ id: "alpha", objective: "x" })
			.catch((error: Error) => error);
		await vi.waitFor(() => expect(fake.calls).toContain("startAgent"));

		await expect(service.closeChildren()).resolves.toEqual({ failed: [] });
		release();

		await expect(pending).resolves.toMatchObject({ code: "cancelled" });
		expect(fake.closedPanes).toEqual(["w1:p1"]);
		expect(fake.prompts).toEqual([]);
		expect(fake.pendingWaits()).toBe(0);
		service.shutdown();
	});

	it("never prompts a run that was cancelled before the pane was ready", async () => {
		const { service, fake } = setupRun();
		const release = fake.holdNext("getAgent");
		const pending = service
			.spawn({ id: "alpha", objective: "late prompt" })
			.catch((error: Error) => error);
		await vi.waitFor(() => expect(fake.calls).toContain("getAgent"));

		await expect(service.stop("alpha")).resolves.toEqual({
			id: "alpha",
			status: "cancelled",
			worktreeCleanup: "not_applicable",
		});
		release();

		await expect(pending).resolves.toMatchObject({ code: "cancelled" });
		expect(fake.prompts).toEqual([]);
		expect(fake.closedPanes).toEqual(["w1:p1"]);
		service.shutdown();
	});
});
