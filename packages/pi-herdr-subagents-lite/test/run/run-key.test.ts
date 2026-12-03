import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readChildResult } from "../../src/protocol/index.ts";
import { cleanupRuns, setupRun, writeResult } from "../support/run-env.ts";

afterEach(async () => {
	await cleanupRuns();
});

/** 同一毫秒内的两个并行 spawn 只有随机源不同：固定住它，断言就不靠运气。 */
function stubRandom(value: number): () => number {
	return () => value;
}

describe("spawn run key", () => {
	it("gives a repeated id its own directories when another session spawns it", async () => {
		const first = setupRun();
		const before = await first.service.spawn({
			id: "alpha",
			objective: "first",
		});
		await writeResult(before.runDir, {
			seq: 1,
			state: "turn_end",
			text: "stale answer",
		});
		first.service.shutdown();

		// 父会话重载：状态表是空的，但 runs/ 与 sessions/ 还在磁盘上。
		const second = setupRun({
			runsDir: first.runsDir,
			sessionsDir: first.sessionsDir,
		});
		const after = await second.service.spawn({
			id: "alpha",
			objective: "second",
		});

		expect(after.runKey).not.toBe(before.runKey);
		expect(after.runDir).toBe(join(first.runsDir, after.runKey));
		expect(after.sessionFile).toBe(
			join(first.sessionsDir, after.runKey, "session.jsonl"),
		);
		// 旧 result.json 待在自己的 runKey 目录里，新 run 读不到。
		await expect(readChildResult(after.runDir)).resolves.toBeUndefined();
		await expect(readChildResult(before.runDir)).resolves.toMatchObject({
			text: "stale answer",
		});
		second.service.shutdown();
	});

	it("keeps two parallel spawns of the same id in separate directories", async () => {
		const left = setupRun({ random: stubRandom(0.1) });
		const right = setupRun({
			runsDir: left.runsDir,
			sessionsDir: left.sessionsDir,
			random: stubRandom(0.9),
		});

		const [first, second] = await Promise.all([
			left.service.spawn({ id: "alpha", objective: "left" }),
			right.service.spawn({ id: "alpha", objective: "right" }),
		]);

		expect(first.runKey).not.toBe(second.runKey);
		expect(first.runDir).not.toBe(second.runDir);
		expect(first.sessionFile).not.toBe(second.sessionFile);
		// 两条记录互不覆盖：各自的 tab 带自己的产物目录。
		expect(left.fake.tabs[0]?.env.PI_SUBAGENT_RUN_DIR).toBe(first.runDir);
		expect(right.fake.tabs[0]?.env.PI_SUBAGENT_RUN_DIR).toBe(second.runDir);
		left.service.shutdown();
		right.service.shutdown();
	});
});
