import { afterEach, describe, expect, it, vi } from "vitest";
import type { HerdrClient } from "../../src/herdr/index.ts";
import { cleanupRuns, setupRun } from "../support/run-env.ts";

afterEach(async () => {
	await cleanupRuns();
});

/** 只观察 watcher 传下来的 signal；底层等待仍由 fake client 持有。 */
function trackSignals(signals: Array<AbortSignal | undefined>) {
	return (client: HerdrClient): HerdrClient => ({
		...client,
		waitAgent(target, until, timeoutMs, signal) {
			signals.push(signal);
			return client.waitAgent(target, until, timeoutMs);
		},
	});
}

describe("readiness wait abort", () => {
	it("stops polling as soon as the run is cancelled", async () => {
		const { service, fake } = setupRun();
		// 永远不就绪：只有 aborted 复查能把这轮等待提前结束。
		fake.queueReadiness(...Array<boolean>(100).fill(false));
		const spawning = service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.readyPolls.length).toBeGreaterThan(0));

		const started = Date.now();
		await service.stop("alpha");
		await expect(spawning).rejects.toMatchObject({ code: "cancelled" });

		// 30s 就绪预算没有被等满；放宽上界避免机器繁忙时误报。
		expect(Date.now() - started).toBeLessThan(5_000);
		expect(fake.readyPolls.length).toBeLessThan(5);
		service.shutdown();
	});
});

describe("watch abort", () => {
	it("passes an abort signal to agent.wait and aborts it on stop", async () => {
		const signals: Array<AbortSignal | undefined> = [];
		const { service, fake } = setupRun({ wrapClient: trackSignals(signals) });
		await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));
		expect(signals.at(-1)).toBeInstanceOf(AbortSignal);
		expect(signals.at(-1)?.aborted).toBe(false);

		await service.stop("alpha");

		await vi.waitFor(() => expect(signals.at(-1)?.aborted).toBe(true));
		service.shutdown();
	});

	it("aborts every in-flight wait when the session closes its children", async () => {
		const signals: Array<AbortSignal | undefined> = [];
		const { service, fake } = setupRun({ wrapClient: trackSignals(signals) });
		await service.spawn({ id: "alpha", objective: "x" });
		await service.spawn({ id: "beta", objective: "y" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(2));

		await service.closeChildren();

		await vi.waitFor(() =>
			expect(signals.filter((signal) => signal?.aborted === true)).toHaveLength(
				2,
			),
		);
	});
});
