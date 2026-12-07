import { describe, expect, it } from "vitest";
import { planCompaction } from "../../src/compaction/cut.ts";
import { buildDraft } from "../../src/compaction/draft.ts";
import type { CompactionPlan } from "../../src/compaction/plan.ts";
import { type ConfigOverrides, configWith, history, turns } from "./fixture.ts";

/** 8 轮、每轮 9000 token，接一轮 65000 token 的工具输出，再接 3 个短回合。 */
const ENTRIES = history([
	...turns(8, 8_900),
	{ role: "user", tokens: 100, turnStart: true },
	{ role: "tool", tokens: 65_000 },
	{ role: "assistant", tokens: 100 },
	...turns(3, 50),
]);

const SUMMARY = "Archived session history.\n\n## Facts\n- ran pnpm test";
const PAGES = new Map([
	["e0", "C:/agent/pi-download-more-ram/pages/s1/e0-aaaa.md"],
	["e17", "C:/agent/pi-download-more-ram/pages/s1/e17-bbbb.md"],
]);
const NOTES = new Map([["e17", "The build log of the failing run."]]);

function planOf(overrides: ConfigOverrides = {}): CompactionPlan {
	const planned = planCompaction({
		config: configWith(overrides),
		entries: ENTRIES,
		contextWindow: 200_000,
		usageTokens: null,
	});
	if (planned === undefined)
		throw new Error("fixture must reach the watermark");
	return planned;
}

const PLAN = planOf();

function draftOf(overrides: ConfigOverrides = {}, gitStatus?: string) {
	return buildDraft({
		config: configWith(overrides),
		plan: PLAN,
		summary: SUMMARY,
		pages: PAGES,
		notes: NOTES,
		gitStatus,
	});
}

describe("buildDraft", () => {
	it("carries the cut and the summary through", () => {
		expect(draftOf().firstKeptEntryId).toBe("e16");
		expect(draftOf().summary).toContain("## Facts");
	});

	it("replaces the big tool output with its note and cold page", () => {
		expect(draftOf().contextEdits).toEqual([
			{
				targetId: "e17",
				replacement:
					"The build log of the failing run.\nRaw output: C:/agent/pi-download-more-ram/pages/s1/e17-bbbb.md",
			},
		]);
	});

	it("falls back to a plain label without a note", () => {
		const draft = buildDraft({
			config: configWith(),
			plan: PLAN,
			summary: SUMMARY,
			pages: PAGES,
		});

		expect(draft.contextEdits[0]?.replacement).toContain("65000 tokens");
		expect(draft.contextEdits[0]?.replacement).toContain("e17-bbbb.md");
	});

	it("falls back to the plain label for a blank note", () => {
		for (const note of ["", "   "]) {
			const draft = buildDraft({
				config: configWith(),
				plan: PLAN,
				summary: SUMMARY,
				pages: PAGES,
				notes: new Map([["e17", note]]),
			});

			expect(draft.contextEdits[0]?.replacement).toBe(
				"Tool output archived (65000 tokens).\nRaw output: C:/agent/pi-download-more-ram/pages/s1/e17-bbbb.md",
			);
		}
	});

	it("lists every cold page in details", () => {
		expect(draftOf().details.pages).toEqual([...PAGES.values()]);
	});

	it("lists a shared page path once, in first-seen order", () => {
		const pages = new Map([
			["e0", "C:/agent/p0.md"],
			["e17", "C:/agent/p17.md"],
			["e1", "C:/agent/p0.md"],
		]);
		const draft = buildDraft({
			config: configWith(),
			plan: PLAN,
			summary: SUMMARY,
			pages,
		});

		expect(draft.details.pages).toEqual(["C:/agent/p0.md", "C:/agent/p17.md"]);
	});

	it("leaves tokensBefore and continue to the host", () => {
		expect(Object.keys(draftOf()).sort()).toEqual([
			"contextEdits",
			"details",
			"firstKeptEntryId",
			"summary",
		]);
	});

	it("appends the git snapshot when guidance asks for it", () => {
		const draft = draftOf({}, " M src/compaction/draft.ts");

		expect(draft.summary).toContain("## Git status");
		expect(draft.summary).toContain("M src/compaction/draft.ts");
		expect(draft.summary).toContain("ran pnpm test");
	});

	it("skips the git snapshot when guidance turns it off", () => {
		const draft = draftOf({ guidance: { includeGitStatus: false } }, " M a.ts");

		expect(draft.summary).not.toContain("## Git status");
	});

	it("refuses to replace an entry with no cold page", () => {
		expect(() =>
			buildDraft({
				config: configWith(),
				plan: PLAN,
				summary: SUMMARY,
				pages: new Map(),
			}),
		).toThrow(/e17/);
	});
});
