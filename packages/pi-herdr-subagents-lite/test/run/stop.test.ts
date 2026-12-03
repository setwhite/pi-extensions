import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanupRuns, setupRun, writeResult } from "../support/run-env.ts";

afterEach(async () => {
	await cleanupRuns();
});

describe("stop", () => {
	it("closes the pane once and stays idempotent", async () => {
		const { service, fake } = setupRun();
		await service.spawn({ id: "alpha", objective: "x" });

		await expect(service.stop("alpha")).resolves.toEqual({
			id: "alpha",
			status: "cancelled",
		});
		await expect(service.stop("alpha")).resolves.toEqual({
			id: "alpha",
			status: "cancelled",
		});

		expect(fake.closedPanes).toEqual(["w1:p1"]);
		expect(service.inspect("alpha")[0]?.status).toBe("cancelled");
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
		const { service, fake, batches } = setupRun({ aggregateWindowMs: 100 });
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		await writeResult(runDir, { seq: 1, state: "turn_end", text: "done" });
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(fake.closedPanes).toEqual(["w1:p1"]));
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(batches).toHaveLength(0);

		service.shutdown();
		await new Promise((resolve) => setTimeout(resolve, 150));

		expect(batches).toHaveLength(0);
	});

	it("does not deliver queued results when closing children", async () => {
		const { service, fake, batches } = setupRun({ aggregateWindowMs: 100 });
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		await writeResult(runDir, { seq: 1, state: "turn_end", text: "done" });
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(fake.closedPanes).toEqual(["w1:p1"]));
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(batches).toHaveLength(0);

		await service.closeChildren();
		await new Promise((resolve) => setTimeout(resolve, 150));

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
