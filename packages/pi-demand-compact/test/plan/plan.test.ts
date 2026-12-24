import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../src/config/index.ts";
import {
	effectiveWatermark,
	type PlanEntry,
	planCompaction,
	triggerCutIndex,
	triggerThreshold,
} from "../../src/plan/index.ts";

function entry(
	id: string,
	kind: PlanEntry["kind"] = "assistant",
	tokens = 100,
	extra: Partial<PlanEntry> = {},
): PlanEntry {
	return { id, kind, tokens, ...extra };
}

function config(
	patch: { watermark?: number; hotZone?: number; reserveTokens?: number } = {},
) {
	const next = structuredClone(DEFAULTS);
	if (patch.watermark !== undefined) next.watermark.tokens = patch.watermark;
	next.watermark.reserveTokens = patch.reserveTokens ?? 0;
	if (patch.hotZone !== undefined) next.hotZone.tokens = patch.hotZone;
	return next;
}

describe("plan", () => {
	it("uses min(watermark.tokens, window - reserve) and never below zero", () => {
		expect(
			effectiveWatermark(config({ watermark: 1000, reserveTokens: 200 }), 2000),
		).toBe(1000);
		expect(
			effectiveWatermark(config({ watermark: 1000, reserveTokens: 200 }), 900),
		).toBe(700);
		expect(
			effectiveWatermark(config({ watermark: 1000, reserveTokens: 200 }), 100),
		).toBe(0);
	});

	it("triggers at watermark minus hot zone", () => {
		expect(
			triggerThreshold(config({ watermark: 1000, hotZone: 150 }), 2000),
		).toBe(850);
		expect(
			triggerThreshold(config({ watermark: 1000, hotZone: 1200 }), 2000),
		).toBe(0);
	});

	it("pages everything before the trigger when below the watermark", () => {
		const entries = [
			entry("u1", "user"),
			entry("a1"),
			entry("u2", "user"),
			entry("a2"),
		];
		expect(
			triggerCutIndex(
				entries,
				config({ watermark: 1000, hotZone: 300 }),
				2000,
				850,
			),
		).toBe(4);
	});

	it("keeps the last complete turn when a single turn crosses both lines and fits the hot zone", () => {
		const entries = [
			entry("u1", "user", 100),
			entry("a1", "assistant", 100),
			entry("u2", "user", 100),
			entry("a2", "assistant", 100),
		];
		expect(
			triggerCutIndex(
				entries,
				config({ watermark: 1000, hotZone: 250 }),
				2000,
				1000,
			),
		).toBe(2);
	});

	it("folds an oversized trailing turn into cold pages with an empty hot zone", () => {
		const entries = [
			entry("u1", "user", 100),
			entry("a1", "assistant", 100),
			entry("u2", "user", 600),
			entry("a2", "assistant", 600),
		];
		expect(
			triggerCutIndex(
				entries,
				config({ watermark: 1000, hotZone: 250 }),
				2000,
				1000,
			),
		).toBe(4);
	});

	it("keeps messages appended after trigger as the hot zone", () => {
		const entries = [
			entry("u1", "user"),
			entry("a1"),
			entry("u2", "user"),
			entry("a2"),
		];
		const result = planCompaction({
			config: config({ watermark: 1000, hotZone: 300 }),
			entries,
			contextWindow: 2000,
			usageTokens: 1000,
			fixedTokens: 0,
			summaryTokens: 20,
			cutIndex: 2,
		});
		if (result.kind !== "plan") throw new Error("expected plan");
		expect(result.plan.cutIndex).toBe(2);
		expect(result.plan.firstKeptEntryId).toBe("u2");
		expect(result.plan.hotZoneTokens).toBe(200);
	});

	it("uses retain-none when the hot zone is empty", () => {
		const entries = [entry("u1", "user"), entry("a1")];
		const result = planCompaction({
			config: config({ watermark: 1000, hotZone: 300 }),
			entries,
			contextWindow: 2000,
			usageTokens: 1000,
			fixedTokens: 0,
			summaryTokens: 20,
			cutIndex: 2,
		});
		if (result.kind !== "plan") throw new Error("expected plan");
		expect(result.plan.firstKeptEntryId).toBeNull();
		expect(result.plan.hotZoneTokens).toBe(0);
	});

	it("reports below below the watermark unless manual", () => {
		const entries = [entry("u1", "user", 100), entry("a1")];
		const input = {
			config: config({ watermark: 1000, hotZone: 300 }),
			entries,
			contextWindow: 2000,
			usageTokens: 500,
			fixedTokens: 0,
			summaryTokens: 20,
		};
		expect(planCompaction(input)).toEqual({ kind: "below" });
		expect(planCompaction({ ...input, manual: true }).kind).toBe("plan");
	});

	it("skips when the cut is unsafe or the result still reaches the watermark", () => {
		const entries = [entry("u1", "user"), entry("a1")];
		expect(
			planCompaction({
				config: config({ watermark: 1000, hotZone: 300 }),
				entries,
				contextWindow: 2000,
				usageTokens: 1000,
				fixedTokens: 0,
				summaryTokens: 20,
				cutIndex: 99,
			}),
		).toEqual({ kind: "skip", reason: "no-cut" });
		expect(
			planCompaction({
				config: config({ watermark: 1000, hotZone: 300 }),
				entries,
				contextWindow: 2000,
				usageTokens: 1000,
				fixedTokens: 0,
				summaryTokens: 850,
				cutIndex: 0,
			}),
		).toEqual({ kind: "skip", reason: "over-watermark" });
	});

	it("treats tool results as unsafe cut points", () => {
		const entries = [
			entry("u1", "user"),
			entry("a1", "assistant", 100, { toolCallIds: ["c1"] }),
			entry("t1", "toolResult", 100, { toolCallId: "c1" }),
		];
		expect(
			planCompaction({
				config: config({ watermark: 1000, hotZone: 300 }),
				entries,
				contextWindow: 2000,
				usageTokens: 1000,
				fixedTokens: 0,
				summaryTokens: 20,
				cutIndex: 2,
			}),
		).toEqual({ kind: "skip", reason: "no-cut" });
	});

	it("counts fixed system and tool context against the watermark", () => {
		const entries = [entry("u1", "user"), entry("a1")];
		expect(
			planCompaction({
				config: config({ watermark: 1000, hotZone: 300 }),
				entries,
				contextWindow: 2000,
				usageTokens: 1000,
				fixedTokens: 900,
				summaryTokens: 20,
				cutIndex: 0,
			}),
		).toEqual({ kind: "skip", reason: "over-watermark" });
	});
});
