import { afterEach, describe, expect, it, vi } from "vitest";
import { writeChildResult } from "../../src/protocol/index.ts";
import { stalledMs } from "../../src/run/rules.ts";
import { cleanupRuns, setupRun } from "../support/run-env.ts";

afterEach(async () => {
	await cleanupRuns();
});

describe("stall warning", () => {
	it("delivers one stalled notice per silent window without killing the pane", async () => {
		const { service, fake, batches } = setupRun({ stallWarnMs: 30 });
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });

		await vi.waitFor(() => expect(fake.waitTimeouts.at(-1)).toBe(30));
		await vi.waitFor(() =>
			expect(batches.some((batch) => batch[0]?.notice === "stalled")).toBe(
				true,
			),
		);

		const stall = batches.find((batch) => batch[0]?.notice === "stalled")?.[0];
		expect(stall).toMatchObject({
			id: "alpha",
			status: "running",
			notice: "stalled",
			silentMs: 30,
			paths: {},
		});
		expect(stall?.summary).toBeUndefined();
		expect(fake.closedPanes).toEqual([]);
		expect(service.inspect("alpha")[0]?.status).toBe("running");

		// 提醒之后重新挂上 wait：子代理稍后完成仍正常结算。
		await vi.waitFor(() => expect(fake.pendingWaits()).toBeGreaterThan(0));
		await writeChildResult(runDir, {
			state: "turn_end",
			text: "late answer",
		});
		fake.resolveWait("idle");

		await vi.waitFor(() =>
			expect(service.inspect("alpha")[0]?.status).toBe("done"),
		);
		expect(batches.at(-1)?.[0]).toMatchObject({
			status: "done",
			summary: "late answer",
		});
		service.shutdown();
	});

	it("warns again after another silent window with the accumulated duration", async () => {
		const { service, fake, batches } = setupRun({ stallWarnMs: 30 });
		await service.spawn({ id: "alpha", objective: "x" });

		await vi.waitFor(
			() =>
				expect(
					batches.filter((batch) => batch[0]?.notice === "stalled").length,
				).toBeGreaterThanOrEqual(2),
			{ timeout: 1000 },
		);
		const notices = batches
			.filter((batch) => batch[0]?.notice === "stalled")
			.map((batch) => batch[0]);
		expect(notices[0]?.silentMs).toBe(30);
		expect(notices[1]?.silentMs).toBeGreaterThanOrEqual(60);
		expect(fake.closedPanes).toEqual([]);
		service.shutdown();
	});

	it("clamps accumulated duration to whole windows when the timer fires early", () => {
		expect(stalledMs(30, 1, 0)).toBe(30);
		expect(stalledMs(30, 2, 29)).toBe(60);
		expect(stalledMs(30, 3, 58)).toBe(90);
		expect(stalledMs(30, 2, 45)).toBe(75);
	});

	it("does not re-arm a timeout when stallWarnMs is 0", async () => {
		const { service, fake, batches } = setupRun();
		await service.spawn({ id: "alpha", objective: "x" });

		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));
		await new Promise((resolve) => setTimeout(resolve, 50));

		expect(fake.waitTimeouts.every((value) => value === undefined)).toBe(true);
		expect(batches).toHaveLength(0);
		service.shutdown();
	});
});
