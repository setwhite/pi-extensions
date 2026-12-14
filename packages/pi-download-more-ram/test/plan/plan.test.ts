import { describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import {
	type CompactionPlan,
	cutPoints,
	effectiveWatermark,
	historyTokens,
	type PlanEntry,
	planCompaction,
	planToolOffload,
	reachedWatermark,
	selectOffloads,
} from "../../src/plan/index.ts";

function config(
	patch: {
		watermark?: number;
		reserveTokens?: number;
		hotZone?: number;
		maxToolResult?: number;
	} = {},
): Config {
	const next = structuredClone(DEFAULTS);
	if (patch.watermark !== undefined) next.watermark.tokens = patch.watermark;
	if (patch.reserveTokens !== undefined) {
		next.watermark.reserveTokens = patch.reserveTokens;
	}
	if (patch.hotZone !== undefined) next.hotZone.tokens = patch.hotZone;
	if (patch.maxToolResult !== undefined) {
		next.hotZone.maxToolResultTokens = patch.maxToolResult;
	}
	return next;
}

function entry(
	id: string,
	kind: PlanEntry["kind"],
	tokens: number,
	extra: Partial<PlanEntry> = {},
): PlanEntry {
	return { id, kind, tokens, ...extra };
}

function planOf(input: {
	entries: readonly PlanEntry[];
	hotZone?: number;
	watermark?: number;
	summaryTokens: number;
	usageTokens?: number | null;
	manual?: boolean;
	pointerTokens?: number;
	allowOffload?: boolean;
}): ReturnType<typeof planCompaction> {
	return planCompaction({
		config: config({
			watermark: input.watermark ?? 500,
			reserveTokens: 0,
			hotZone: input.hotZone ?? 300,
			maxToolResult: 200,
		}),
		entries: input.entries,
		contextWindow: 1_000,
		usageTokens: input.usageTokens ?? 1_000,
		summaryTokens: input.summaryTokens,
		pointerTokens: input.pointerTokens ?? 10,
		manual: input.manual ?? false,
		allowOffload: input.allowOffload,
	});
}

function planned(result: ReturnType<typeof planCompaction>): CompactionPlan {
	if (result.kind !== "plan")
		throw new Error(`expected a plan, got ${result.kind}`);
	return result.plan;
}

describe("watermark", () => {
	it("takes the configured line unless the window minus reserve is smaller", () => {
		expect(effectiveWatermark(config({ watermark: 131_072 }), 200_000)).toBe(
			131_072,
		);
		expect(
			effectiveWatermark(
				config({ watermark: 131_072, reserveTokens: 16_384 }),
				64_000,
			),
		).toBe(47_616);
	});

	it("never goes below zero on a tiny window", () => {
		expect(
			effectiveWatermark(
				config({ watermark: 131_072, reserveTokens: 16_384 }),
				8_000,
			),
		).toBe(0);
	});

	it("reaches at the line and not before it", () => {
		const settings = config({ watermark: 500, reserveTokens: 0 });

		expect(reachedWatermark(settings, 1_000, 500)).toBe(true);
		expect(reachedWatermark(settings, 1_000, 499)).toBe(false);
	});

	it("uses reported usage and falls back to the entry sum", () => {
		const entries = [entry("e0", "user", 100), entry("e1", "assistant", 40)];

		expect(historyTokens(entries, 900)).toBe(900);
		expect(historyTokens(entries, null)).toBe(140);
	});
});

describe("cutPoints", () => {
	it("never cuts between an assistant tool call and its results", () => {
		const entries = [
			entry("e0", "user", 10),
			entry("e1", "assistant", 10, { toolCallIds: ["a"] }),
			entry("e2", "toolResult", 10, { toolCallId: "a" }),
			entry("e3", "assistant", 10),
			entry("e4", "user", 10),
			entry("e5", "assistant", 10, { toolCallIds: ["b"] }),
			entry("e6", "toolResult", 10, { toolCallId: "b" }),
			entry("e7", "user", 10),
			entry("e8", "assistant", 10),
		];

		expect(cutPoints(entries)).toEqual([3, 4, 7]);
	});

	it("waits for every parallel tool result before it cuts", () => {
		const entries = [
			entry("e0", "user", 10),
			entry("e1", "assistant", 10, { toolCallIds: ["a", "b"] }),
			entry("e2", "toolResult", 10, { toolCallId: "a" }),
			entry("e3", "toolResult", 10, { toolCallId: "b" }),
			entry("e4", "user", 10),
			entry("e5", "assistant", 10),
		];

		expect(cutPoints(entries)).toEqual([4]);
	});

	it("does not leave an empty hot zone", () => {
		const entries = [entry("e0", "user", 10), entry("e1", "assistant", 10)];

		expect(cutPoints(entries)).toEqual([]);
	});
});

describe("selectOffloads", () => {
	it("takes every oversized tool result once", () => {
		const hotZone = [
			entry("e0", "user", 10),
			entry("e1", "toolResult", 300),
			entry("e2", "toolResult", 201),
			entry("e3", "toolResult", 300, { offloaded: true }),
			entry("e4", "assistant", 300),
		];

		expect(selectOffloads(hotZone, 200)).toEqual([
			{ entryId: "e1", tokens: 300 },
			{ entryId: "e2", tokens: 201 },
		]);
	});

	it("uses the strict boundary: equal to the threshold is left alone", () => {
		expect(selectOffloads([entry("e0", "toolResult", 200)], 200)).toEqual([]);
	});
});

describe("planCompaction", () => {
	it("returns below when the history is under the line", () => {
		const result = planOf({
			entries: [entry("e0", "user", 100), entry("e1", "assistant", 100)],
			watermark: 500,
			usageTokens: 499,
			summaryTokens: 10,
		});

		expect(result).toEqual({ kind: "below" });
	});

	it("keeps the largest suffix that fits the hot-zone target", () => {
		const entries = [
			entry("e0", "user", 100),
			entry("e1", "assistant", 100),
			entry("e2", "user", 100),
			entry("e3", "assistant", 100),
			entry("e4", "user", 100),
			entry("e5", "assistant", 100),
		];

		const plan = planned(
			planOf({ entries, hotZone: 250, watermark: 1_000, summaryTokens: 10 }),
		);

		expect(plan.cutIndex).toBe(4);
		expect(plan.firstKeptEntryId).toBe("e4");
		expect(plan.hotZone.map((item) => item.id)).toEqual(["e4", "e5"]);
	});

	it("keeps the last turn even when it alone exceeds the target", () => {
		const entries = [
			entry("e0", "user", 500),
			entry("e1", "assistant", 500),
			entry("e2", "user", 100),
			entry("e3", "assistant", 100),
		];

		const plan = planned(
			planOf({ entries, hotZone: 150, watermark: 500, summaryTokens: 10 }),
		);

		expect(plan.firstKeptEntryId).toBe("e2");
		expect(plan.hotZoneTokens).toBe(200);
	});

	it("counts replaced tool results at the pointer size", () => {
		const entries = [
			entry("e0", "user", 100),
			entry("e1", "assistant", 100),
			entry("e2", "toolResult", 300),
			entry("e3", "assistant", 100),
		];

		const plan = planned(
			planOf({
				entries,
				hotZone: 700,
				watermark: 1_000,
				summaryTokens: 10,
				pointerTokens: 10,
			}),
		);

		expect(plan.edits).toEqual([{ entryId: "e2", tokens: 300 }]);
		expect(plan.hotZoneTokens).toBe(10 + 100);
	});

	it("leaves big tool results in place when context edits are unavailable", () => {
		const entries = [
			entry("e0", "user", 100),
			entry("e1", "assistant", 100),
			entry("e2", "toolResult", 300),
			entry("e3", "assistant", 100),
		];

		const plan = planned(
			planOf({
				entries,
				hotZone: 700,
				watermark: 1_000,
				summaryTokens: 10,
				allowOffload: false,
			}),
		);

		expect(plan.edits).toEqual([]);
		expect(plan.hotZoneTokens).toBe(400);
	});

	it("shrinks the hot zone until the estimated result is below the line", () => {
		const entries = [
			entry("e0", "user", 100),
			entry("e1", "assistant", 100),
			entry("e2", "user", 100),
			entry("e3", "assistant", 100),
			entry("e4", "user", 100),
			entry("e5", "assistant", 100),
			entry("e6", "user", 100),
			entry("e7", "assistant", 100),
		];

		const plan = planned(
			planOf({ entries, hotZone: 400, watermark: 500, summaryTokens: 250 }),
		);

		expect(plan.cutIndex).toBe(6);
		expect(plan.hotZoneTokens).toBe(200);
	});

	it("skips when even the smallest hot zone stays at or above the line", () => {
		const entries = [
			entry("e0", "user", 100),
			entry("e1", "assistant", 100),
			entry("e2", "user", 100),
			entry("e3", "assistant", 100),
		];

		expect(
			planOf({ entries, hotZone: 500, watermark: 500, summaryTokens: 300 }),
		).toEqual({ kind: "skip", reason: "over-watermark" });
	});

	it("skips when there is no cut that leaves a hot zone", () => {
		expect(
			planOf({
				entries: [entry("e0", "user", 100), entry("e1", "assistant", 100)],
				summaryTokens: 10,
			}),
		).toEqual({ kind: "skip", reason: "no-cut" });
	});

	it("lets manual compaction bypass the below check", () => {
		const entries = [
			entry("e0", "user", 100),
			entry("e1", "assistant", 100),
			entry("e2", "user", 100),
			entry("e3", "assistant", 100),
		];

		expect(
			planOf({ entries, usageTokens: 100, summaryTokens: 10, manual: true }),
		).toMatchObject({ kind: "plan" });
	});
});

describe("planToolOffload (Level 1)", () => {
	it("triggers Level 1 when cold tool inputs and outputs meet both savings and target thresholds", () => {
		const cfg = structuredClone(DEFAULTS);
		const entries = [
			entry("e0", "user", 2_000),
			entry("e1", "assistant", 36_000, {
				toolCallIds: ["c1"],
				inputOffloadTokens: 35_000,
			}),
			entry("e2", "toolResult", 40_000, { toolCallId: "c1" }),
			entry("e3", "assistant", 4_000),
			entry("e4", "user", 2_000),
			entry("e5", "assistant", 10_000),
		];
		const plan = planToolOffload({
			config: cfg,
			entries,
			contextWindow: 200_000,
			usageTokens: 132_000,
			pointerTokens: 64,
		});
		expect(plan).toBeDefined();
		expect(plan?.edits).toEqual([
			{ entryId: "e1", tokens: 35_000, direction: "input" },
			{ entryId: "e2", tokens: 40_000, direction: "output" },
		]);
		expect(plan?.freedTokens).toBe(74_872);
		expect(plan?.afterTokens).toBe(132_000 - 74_872);
	});

	it("skips Level 1 when savings are below minSavingsTokens (jumping straight to Level 2)", () => {
		const cfg = structuredClone(DEFAULTS);
		const entries = [
			entry("e0", "user", 2_000),
			entry("e1", "assistant", 1_000, { toolCallIds: ["c1"] }),
			entry("e2", "toolResult", 12_000, { toolCallId: "c1" }),
			entry("e3", "assistant", 4_000),
			entry("e4", "user", 2_000),
			entry("e5", "assistant", 10_000),
		];
		expect(
			planToolOffload({
				config: cfg,
				entries,
				contextWindow: 200_000,
				usageTokens: 132_000,
			}),
		).toBeUndefined();
	});

	it("scales thresholds on smaller windows and honors explicit ratio overrides", () => {
		const cfg = structuredClone(DEFAULTS);
		cfg.tools.minSavingsRatio = 0.5;
		cfg.tools.targetRatio = 0.5;
		const entries = [
			entry("e0", "user", 1_000),
			entry("e1", "assistant", 1_000, { toolCallIds: ["c1"] }),
			entry("e2", "toolResult", 26_000, { toolCallId: "c1" }),
			entry("e3", "user", 1_000),
			entry("e4", "assistant", 10_000),
		];
		// contextWindow 64K - reserve 16K = 48K watermark -> 50% = 24K savings / <= 24K after.
		const plan = planToolOffload({
			config: cfg,
			entries,
			contextWindow: 65_536,
			usageTokens: 49_152,
			pointerTokens: 64,
		});
		expect(plan?.edits).toHaveLength(1);
		expect(plan?.afterTokens).toBeLessThanOrEqual(24_576);
	});
});
