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

describe("turn-aligned cuts and sealed alignment", () => {
	it("never cuts inside a multi-entry turn even when minTokens falls mid-turn", () => {
		// 3 轮，每轮 3 条（user + tool + assistant = 15,000 token）；minTokens=20,000, minTurns=1。
		// 若按条目切会落进第 2 轮中间，按完整轮切必须落在轮首（e3 或 e6）。
		const entries = history([
			{ role: "user", tokens: 5_000, turnStart: true },
			{ role: "tool", tokens: 5_000 },
			{ role: "assistant", tokens: 5_000 },
			{ role: "user", tokens: 5_000, turnStart: true },
			{ role: "tool", tokens: 5_000 },
			{ role: "assistant", tokens: 5_000 },
			{ role: "user", tokens: 5_000, turnStart: true },
			{ role: "tool", tokens: 5_000 },
			{ role: "assistant", tokens: 5_000 },
		]);
		const plan = planCompaction({
			config: configWith({
				hotZone: { minTokens: 20_000, minTurns: 1, maxTokens: 64_000 },
			}),
			entries,
			contextWindow: WINDOW,
			usageTokens: 130_000,
		});

		expect(plan?.firstKeptEntryId).toBe("e6");
		expect(plan?.hotZone[0]?.turnStart).toBe(true);
	});

	it("treats a leading non-turnStart entry as the start of turn 0", () => {
		const entries = history([
			{ role: "assistant", tokens: 10_000 },
			{ role: "tool", tokens: 10_000 },
			{ role: "user", tokens: 10_000, turnStart: true },
			{ role: "assistant", tokens: 10_000 },
		]);
		const plan = planCompaction({
			config: configWith({
				hotZone: { minTokens: 25_000, minTurns: 1, maxTokens: 64_000 },
			}),
			entries,
			contextWindow: WINDOW,
			usageTokens: 130_000,
		});

		expect(plan?.firstKeptEntryId).toBe("e2");
		expect(plan?.candidates.map((e) => e.id)).toEqual(["e0", "e1"]);
	});

	it("aligns the cut to sealedEndIndex in auto mode when remainder + hotZone fits maxTokens", () => {
		// 13 轮（e0..e25），常规切点在 e18（留 4 轮 = 40,000）。
		// 假设前 7 轮已封存（sealedEndIndex = 14），零头 2 轮 + 热区 4 轮 = 60,000 <= maxTokens(64,000)。
		const plan = planCompaction({
			config: configWith(),
			entries: LONG,
			contextWindow: WINDOW,
			usageTokens: null,
			sealedEndIndex: 14,
		});

		expect(plan?.firstKeptEntryId).toBe("e14");
		expect(plan?.candidates).toHaveLength(14);
		expect(plan?.hotZone).toHaveLength(12);
		expect(plan?.hotZoneTokens).toBe(60_000);
	});

	it("falls back to dual-budget cut when remainder + hotZone exceeds maxTokens", () => {
		// sealedEndIndex = 10 -> 尾部 8 轮 = 80,000 > maxTokens(64,000)，不得强留零头。
		const plan = planCompaction({
			config: configWith(),
			entries: LONG,
			contextWindow: WINDOW,
			usageTokens: null,
			sealedEndIndex: 10,
		});

		expect(plan?.firstKeptEntryId).toBe("e18");
		expect(plan?.hotZoneTokens).toBe(40_000);
	});

	it("ignores sealedEndIndex in manual mode", () => {
		const plan = planCompaction({
			config: configWith(),
			entries: LONG,
			contextWindow: WINDOW,
			usageTokens: null,
			manual: true,
			sealedEndIndex: 14,
		});

		expect(plan?.firstKeptEntryId).toBe("e18");
		expect(plan?.hotZoneTokens).toBe(40_000);
	});

	it("still offloads oversized tool output in a single long turn when allowContextEdits is true", () => {
		const entries = history([
			{ role: "user", tokens: 100, turnStart: true },
			{ role: "tool", tokens: 130_000 },
			{ role: "assistant", tokens: 100 },
		]);

		const allowed = planCompaction({
			config: configWith(),
			entries,
			contextWindow: WINDOW,
			usageTokens: null,
		});
		const disallowed = planCompaction({
			config: configWith(),
			entries,
			contextWindow: WINDOW,
			usageTokens: null,
			allowContextEdits: false,
		});

		expect(allowed?.firstKeptEntryId).toBe("e0");
		expect(allowed?.candidates).toEqual([]);
		expect(allowed?.edits).toEqual([{ entryId: "e1", tokens: 130_000 }]);
		expect(allowed?.hotZoneTokens).toBe(264);
		expect(disallowed).toBeUndefined();
	});
});
