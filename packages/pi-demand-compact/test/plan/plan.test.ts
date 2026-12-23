import { describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import {
	type CompactionPlan,
	coldCutIndex,
	cutPoints,
	effectiveWatermark,
	historyTokens,
	type PlanEntry,
	planCompaction,
	reachedWatermark,
} from "../../src/plan/index.ts";

function config(
	patch: { watermark?: number; reserveTokens?: number; hotZone?: number } = {},
): Config {
	const next = structuredClone(DEFAULTS);
	if (patch.watermark !== undefined) next.watermark.tokens = patch.watermark;
	if (patch.reserveTokens !== undefined) {
		next.watermark.reserveTokens = patch.reserveTokens;
	}
	if (patch.hotZone !== undefined) next.hotZone.tokens = patch.hotZone;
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
	firstKeptEntryId?: string;
}): ReturnType<typeof planCompaction> {
	return planCompaction({
		config: config({
			watermark: input.watermark ?? 500,
			reserveTokens: 0,
			hotZone: input.hotZone ?? 300,
		}),
		entries: input.entries,
		contextWindow: 1_000,
		usageTokens: input.usageTokens ?? 1_000,
		summaryTokens: input.summaryTokens,
		manual: input.manual ?? false,
		firstKeptEntryId: input.firstKeptEntryId,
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

describe("coldCutIndex", () => {
	it("leaves the longest safe suffix within the hot-zone target", () => {
		const entries = [
			entry("e0", "user", 100),
			entry("e1", "assistant", 100),
			entry("e2", "user", 100),
			entry("e3", "assistant", 100),
			entry("e4", "user", 100),
			entry("e5", "assistant", 100),
		];

		expect(coldCutIndex(entries, 250)).toBe(4);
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

	it("keeps the original 16K hot zone plus 32K of new messages at 128K", () => {
		const k = 1024;
		const entries = [
			entry("u0", "user", 79 * k),
			entry("a0", "assistant", k),
			entry("u1", "user", 15 * k),
			entry("a1", "assistant", k),
			entry("u2", "user", 31 * k),
			entry("a2", "assistant", k),
		];
		const cut = coldCutIndex(entries.slice(0, 4), 16 * k);
		expect(cut).toBe(2);
		const input = {
			config: DEFAULTS,
			entries,
			contextWindow: 200 * k,
			usageTokens: 128 * k,
			summaryTokens: k,
			firstKeptEntryId: entries[cut ?? 0]?.id,
		};
		expect(planned(planCompaction(input))).toMatchObject({
			firstKeptEntryId: "u1",
			hotZoneTokens: 48 * k,
		});
		expect(planCompaction({ ...input, summaryTokens: 80 * k })).toEqual({
			kind: "skip",
			reason: "over-watermark",
		});
	});

	it.each(["gone", "result"])(
		"does not slide an absent or unsafe frozen cut (%s)",
		(firstKeptEntryId) => {
			const entries = [
				entry("user", "user", 300),
				entry("call", "assistant", 30, { toolCallIds: ["a"] }),
				entry("result", "toolResult", 30, { toolCallId: "a" }),
				entry("last", "assistant", 100),
			];
			expect(planOf({ entries, summaryTokens: 10, firstKeptEntryId })).toEqual({
				kind: "skip",
				reason: "no-cut",
			});
		},
	);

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

	it("leaves hot-zone tool results untouched and reports the full hot zone", () => {
		const entries = [
			entry("e0", "user", 100),
			entry("e1", "assistant", 100),
			entry("e2", "toolResult", 300),
			entry("e3", "assistant", 100),
		];

		const plan = planned(
			planOf({ entries, hotZone: 700, watermark: 1_000, summaryTokens: 10 }),
		);

		expect(plan.hotZone.map((item) => item.id)).toEqual(["e2", "e3"]);
		expect(plan.hotZoneTokens).toBe(400);
		expect("edits" in plan).toBe(false);
	});

	it("uses the fixed cut from coldCutIndex and does not shrink the hot zone", () => {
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

		expect(coldCutIndex(entries, 400)).toBe(4);
		expect(
			planOf({ entries, hotZone: 400, watermark: 500, summaryTokens: 250 }),
		).toEqual({ kind: "skip", reason: "over-watermark" });
	});

	it("uses the same cut as coldCutIndex for the planned hot zone", () => {
		const entries = [
			entry("e0", "user", 100),
			entry("e1", "assistant", 100, { toolCallIds: ["a"] }),
			entry("e2", "toolResult", 100, { toolCallId: "a" }),
			entry("e3", "assistant", 100),
			entry("e4", "user", 100),
			entry("e5", "assistant", 100),
		];

		const cut = coldCutIndex(entries, 250);
		const plan = planned(
			planOf({ entries, hotZone: 250, watermark: 1_000, summaryTokens: 10 }),
		);

		expect(cut).toBe(4);
		expect(plan.cutIndex).toBe(cut);
		expect(plan.hotZone.map((item) => item.id)).toEqual(["e4", "e5"]);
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
