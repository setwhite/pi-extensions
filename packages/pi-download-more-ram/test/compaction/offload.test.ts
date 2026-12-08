import { describe, expect, it } from "vitest";
import { planCompaction } from "../../src/compaction/cut.ts";
import { settleHotZone } from "../../src/compaction/offload.ts";
import type { CompactionPlan } from "../../src/compaction/plan.ts";
import {
	type ConfigOverrides,
	configWith,
	type EntrySpec,
	history,
	turns,
} from "./fixture.ts";

const WINDOW = 200_000;
/** 13 轮、每轮 10000 token：token 线落在 e24，轮次线落在 e18。 */
const LONG_TURNS: EntrySpec[] = turns(13, 9_900);
/** 8 轮、每轮 9000 token，接一轮 65000 token 的工具输出，再接 3 个短回合。 */
const BIG_TOOL: EntrySpec[] = [
	...turns(8, 8_900),
	{ role: "user", tokens: 100, turnStart: true },
	{ role: "tool", tokens: 65_000 },
	{ role: "assistant", tokens: 100 },
	...turns(3, 50),
];
/** 8 轮、每轮 18000 token：热区 72000 越顶，且没有可替换的工具输出。 */
const NO_TOOL: EntrySpec[] = turns(8, 17_900);
/** 工具输出落在热区最旧的一轮里：缩轮之后这条替换要作废。 */
const TOOL_IN_OLDEST_TURN: EntrySpec[] = [
	...turns(4, 24_900),
	{ role: "user", tokens: 100, turnStart: true },
	{ role: "tool", tokens: 10_000 },
	{ role: "assistant", tokens: 14_900 },
	...turns(3, 24_900),
];
/** 14 条、合计 140000 token，全无轮次锚点：硬顶只能靠逐条收缩。 */
const NO_ANCHOR: EntrySpec[] = Array.from({ length: 14 }, (_, index) =>
	index % 2 === 0
		? { role: "tool", tokens: 10_000 }
		: { role: "assistant", tokens: 10_000 },
);
/** 热区里有一条 20000 token 的工具输出，但热区自己没越顶。 */
const BIG_TOOL_UNDER_CEILING: EntrySpec[] = [
	...turns(11, 9_900),
	{ role: "user", tokens: 100, turnStart: true },
	{ role: "tool", tokens: 20_000 },
	{ role: "assistant", tokens: 100 },
	...turns(3, 50),
];

function plan(
	specs: EntrySpec[],
	hotZone?: ConfigOverrides["hotZone"],
): CompactionPlan {
	const config = configWith({ hotZone });
	const planned = planCompaction({
		config,
		entries: history(specs),
		contextWindow: WINDOW,
		usageTokens: null,
	});
	if (planned === undefined)
		throw new Error("fixture must reach the watermark");
	return planned;
}

describe("dual budget", () => {
	it("keeps the turn budget when it retains more entries", () => {
		const planned = plan(LONG_TURNS);

		expect(planned.firstKeptEntryId).toBe("e18");
		expect(planned.hotZoneTokens).toBe(40_000);
	});

	it("keeps the token budget when it retains more entries", () => {
		const planned = plan(LONG_TURNS, { minTokens: 60_000, minTurns: 2 });

		expect(planned.firstKeptEntryId).toBe("e14");
		expect(planned.hotZoneTokens).toBe(60_000);
	});
});

describe("hard ceiling", () => {
	it("replaces the big tool output before shrinking any turn", () => {
		const planned = plan(BIG_TOOL);

		expect(planned.hotZoneTokens).toBeLessThanOrEqual(64_000);
		expect(planned.edits).toEqual([{ entryId: "e17", tokens: 65_000 }]);
		expect(planned.firstKeptEntryId).toBe("e16");
		expect(planned.hotZone.some((entry) => entry.id === "e17")).toBe(true);
		expect(planned.candidates.some((entry) => entry.id === "e17")).toBe(false);
	});

	it("never lists the same entry twice", () => {
		const ids = plan(BIG_TOOL).edits.map((edit) => edit.entryId);

		expect(new Set(ids).size).toBe(ids.length);
	});

	it("shrinks whole turns once when nothing can be replaced", () => {
		const planned = plan(NO_TOOL);

		expect(planned.edits).toEqual([]);
		expect(planned.firstKeptEntryId).toBe("e10");
		expect(planned.hotZoneTokens).toBe(54_000);
		expect(planned.hotZone.length).toBeGreaterThan(0);
	});

	it("drops the replacement whose entry fell out of the hot zone", () => {
		const planned = plan(TOOL_IN_OLDEST_TURN);

		expect(planned.firstKeptEntryId).toBe("e13");
		expect(planned.edits).toEqual([]);
		expect(planned.hotZoneTokens).toBe(50_000);
	});

	it("never splits a turn when no later turn anchor exists, and still offloads tool outputs", () => {
		const settled = settleHotZone(history(NO_ANCHOR), configWith().hotZone);

		expect(settled.dropped).toBe(0);
		expect(settled.tokens).toBe(70_448);
		expect(settled.edits.map((edit) => edit.entryId)).toEqual([
			"e12",
			"e10",
			"e8",
			"e6",
			"e4",
			"e2",
			"e0",
		]);
	});

	it("keeps the entire single turn intact when one turn holds the whole history", () => {
		const settled = settleHotZone(
			history([
				{ role: "user", tokens: 100_000, turnStart: true },
				{ role: "assistant", tokens: 40_000 },
			]),
			configWith().hotZone,
		);

		expect(settled.dropped).toBe(0);
		expect(settled.tokens).toBe(140_000);
	});

	it("skips hot-zone context_edit and shrinks whole turns when allowContextEdits is false", () => {
		const planned = planCompaction({
			config: configWith(),
			entries: history(BIG_TOOL),
			contextWindow: WINDOW,
			usageTokens: null,
			allowContextEdits: false,
		});

		expect(planned?.edits).toEqual([]);
		expect(planned?.firstKeptEntryId).toBe("e19");
		expect(planned?.hotZone[0]?.turnStart).toBe(true);
		expect(planned?.hotZoneTokens).toBe(450);
	});

	it("leaves a hot zone that fits its ceiling alone", () => {
		const planned = plan(BIG_TOOL_UNDER_CEILING);

		expect(planned.firstKeptEntryId).toBe("e22");
		expect(planned.hotZoneTokens).toBe(20_650);
		expect(planned.edits).toEqual([]);
	});
});
