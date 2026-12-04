import { afterEach, describe, expect, it, vi } from "vitest";
import type { RunRecord } from "../../src/run/index.ts";
import { cleanupRuns, setupRun, writeResult } from "../support/run-env.ts";

afterEach(async () => {
	await cleanupRuns();
});

/**
 * 接管探针：arm 之后第一次校验放行，第二次返回真。
 * 对应「watch 查过所有权 → step 里异步等待 → 真正动手前已被接管」的窗口。
 */
function probe() {
	let armed = false;
	let calls = 0;
	const statuses: string[] = [];
	return {
		arm: () => {
			armed = true;
		},
		statuses,
		calls: () => calls,
		isSuperseded: async (record: RunRecord) => {
			if (!armed) {
				return false;
			}
			calls += 1;
			statuses.push(record.status);
			return calls > 1;
		},
	};
}

describe("cross-process takeover mid-step", () => {
	it("does not close the pane or write when taken over before settling", async () => {
		const taken = probe();
		const { service, fake, batches, persists } = setupRun({
			isSuperseded: taken.isSuperseded,
		});
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));
		await writeResult(runDir, { seq: 1, state: "turn_end", text: "done" });
		const writes = persists.count;
		taken.arm();
		fake.resolveWait("idle");

		await vi.waitFor(() => expect(taken.statuses).toContain("done"));
		expect(fake.closedPanes).toEqual([]);
		expect(batches).toEqual([]);
		expect(persists.count).toBe(writes);
		service.shutdown();
	});

	it("does not bump the generation or prompt when taken over before submitting", async () => {
		const taken = probe();
		const { service, fake, batches, persists } = setupRun({
			interruptGraceMs: 5000,
			isSuperseded: taken.isSuperseded,
		});
		await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));
		const prompts = fake.prompts.length;
		await service.steer("alpha", "新指令");
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(2));
		const writes = persists.count;
		taken.arm();
		fake.resolveWait("idle");

		await vi.waitFor(() => expect(taken.calls()).toBe(2));
		expect(fake.prompts).toHaveLength(prompts);
		expect(batches).toEqual([]);
		expect(persists.count).toBe(writes);
		expect(service.inspect("alpha")[0]?.status).toBe("interrupting");
		service.shutdown();
	});
});
