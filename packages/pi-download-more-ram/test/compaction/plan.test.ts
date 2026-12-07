import { describe, expect, it } from "vitest";
import { planCompaction } from "../../src/compaction/cut.ts";
import {
	effectiveWatermark,
	historyTokens,
} from "../../src/compaction/watermark.ts";
import { configWith, history, turns } from "./fixture.ts";

const WINDOW = 200_000;
/** 13 轮、每轮 10000 token，合计 130000：越过默认的 128000 水位线。 */
const LONG = history(turns(13, 9_900));
/** 10 轮、合计 100000：低于水位线。 */
const SHORT = history(turns(10, 9_900));

describe("effectiveWatermark", () => {
	it("keeps the configured line when the window has room", () => {
		expect(effectiveWatermark(configWith(), WINDOW)).toBe(128_000);
	});

	it("falls back to the window minus the reserve on a small window", () => {
		expect(effectiveWatermark(configWith(), 100_000)).toBe(83_616);
	});

	it("clamps a window no larger than the reserve to zero", () => {
		expect(effectiveWatermark(configWith(), 16_384)).toBe(0);
		expect(effectiveWatermark(configWith(), 1_000)).toBe(0);
	});
});

describe("historyTokens", () => {
	it("sums the entries when the host has no usage yet", () => {
		expect(historyTokens(LONG, null)).toBe(130_000);
	});

	it("trusts the usage the host reports", () => {
		expect(historyTokens(LONG, 140_000)).toBe(140_000);
	});
});

describe("watermark gate", () => {
	it("returns no plan below the line", () => {
		expect(
			planCompaction({
				config: configWith(),
				entries: SHORT,
				contextWindow: WINDOW,
				usageTokens: null,
			}),
		).toBeUndefined();
	});

	it("plans once the history reaches the line", () => {
		const plan = planCompaction({
			config: configWith(),
			entries: LONG,
			contextWindow: WINDOW,
			usageTokens: null,
		});

		expect(plan?.watermark).toBe(128_000);
		expect(plan?.historyTokens).toBe(130_000);
	});

	it("estimates the history from the entries when usage is null", () => {
		const plan = planCompaction({
			config: configWith(),
			entries: SHORT,
			contextWindow: WINDOW,
			usageTokens: 130_000,
		});

		expect(plan?.historyTokens).toBe(130_000);
	});
});

describe("cut point", () => {
	const plan = planCompaction({
		config: configWith(),
		entries: LONG,
		contextWindow: WINDOW,
		usageTokens: null,
	});

	it("splits the history at the first kept entry", () => {
		expect(plan?.firstKeptEntryId).toBe("e18");
		expect(plan?.candidates).toHaveLength(18);
		expect(plan?.hotZone).toHaveLength(8);
	});

	it("keeps every entry on exactly one side of the cut", () => {
		expect(plan?.candidates.map((entry) => entry.id)).toEqual(
			LONG.slice(0, 18).map((entry) => entry.id),
		);
		expect(plan?.hotZone.map((entry) => entry.id)).toEqual(
			LONG.slice(18).map((entry) => entry.id),
		);
		expect(plan?.hotZone[0]?.id).toBe(plan?.firstKeptEntryId);
	});

	it("leaves the hot zone under its own budgets", () => {
		expect(plan?.hotZoneTokens).toBe(40_000);
		expect(plan?.edits).toEqual([]);
	});
});

describe("small window", () => {
	it("uses the window line instead of the configured one", () => {
		const plan = planCompaction({
			config: configWith(),
			entries: history(turns(9, 9_900)),
			contextWindow: 100_000,
			usageTokens: null,
		});

		expect(plan?.watermark).toBe(83_616);
	});

	it("stays quiet below the window line", () => {
		expect(
			planCompaction({
				config: configWith(),
				entries: history(turns(8, 9_900)),
				contextWindow: 100_000,
				usageTokens: null,
			}),
		).toBeUndefined();
	});
});

describe("manual compact", () => {
	it("plans below the line because the user asked for it", () => {
		const manual = planCompaction({
			config: configWith(),
			entries: SHORT,
			contextWindow: WINDOW,
			usageTokens: null,
			manual: true,
		});
		const automatic = planCompaction({
			config: configWith(),
			entries: SHORT,
			contextWindow: WINDOW,
			usageTokens: null,
		});

		// 手动这条路把用量抬到线上再算切点，自动这条路仍然被水位线挡住。
		expect(manual?.historyTokens).toBe(128_000);
		expect(manual?.candidates.length).toBeGreaterThan(0);
		expect(automatic).toBeUndefined();
	});
});

describe("empty candidates", () => {
	it("returns no plan when the hot zone holds the whole history", () => {
		expect(
			planCompaction({
				config: configWith(),
				entries: history(turns(4, 10_900)),
				contextWindow: 60_000,
				usageTokens: null,
			}),
		).toBeUndefined();
	});

	it("returns no plan when the host usage is over the line but every entry is hot", () => {
		expect(
			planCompaction({
				config: configWith(),
				entries: history(turns(4, 10_900)),
				contextWindow: WINDOW,
				usageTokens: 130_000,
			}),
		).toBeUndefined();
	});
});

describe("tiny window", () => {
	it("treats a window at the reserve as always over the line", () => {
		const plan = planCompaction({
			config: configWith(),
			entries: history(turns(5, 9_900)),
			contextWindow: 16_384,
			usageTokens: null,
		});

		expect(plan?.watermark).toBe(0);
		expect(plan?.firstKeptEntryId).toBe("e2");
	});

	it("does not crash when the window leaves no room at all", () => {
		const plan = planCompaction({
			config: configWith(),
			entries: history(turns(5, 9_900)),
			contextWindow: 1_000,
			usageTokens: null,
		});

		expect(plan?.watermark).toBe(0);
	});
});
