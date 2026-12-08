import { describe, expect, it } from "vitest";
import type { ArchivedPage } from "../../src/cold-page/index.ts";
import { planCompaction } from "../../src/compaction/cut.ts";
import { buildDraft, type PageIndex } from "../../src/compaction/draft.ts";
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
const DIRECTORY = "C:/agent/pi-download-more-ram/pages/s1";
const TURN_PAGE: ArchivedPage = {
	path: `${DIRECTORY}/turn-e0-aaaa.md`,
	kind: "turn",
	topic: "the first turn",
	entryIds: ["e0"],
	tokens: 8_900,
};
const ENTRY_PAGE: ArchivedPage = {
	path: `${DIRECTORY}/entry-e17-bbbb.md`,
	kind: "entry",
	topic: "build log",
	entryIds: ["e17"],
	tokens: 65_000,
};
const PAGES: PageIndex = {
	directory: DIRECTORY,
	pages: [TURN_PAGE, ENTRY_PAGE],
	byEntry: new Map([
		["e0", TURN_PAGE],
		["e17", ENTRY_PAGE],
	]),
};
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
				replacement: `The build log of the failing run.\nRaw output: \`${ENTRY_PAGE.path}\``,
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
		expect(draft.contextEdits[0]?.replacement).toContain("entry-e17-bbbb.md");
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
				`Tool output archived (65000 tokens).\nRaw output: \`${ENTRY_PAGE.path}\``,
			);
		}
	});

	it("keeps the structured page index in details", () => {
		expect(draftOf().details).toEqual({
			directory: DIRECTORY,
			pages: [TURN_PAGE, ENTRY_PAGE],
		});
	});

	it("renders one pointer per turn page and keeps entry pages out of it", () => {
		const summary = draftOf().summary;

		expect(summary).toContain("## Pages");
		expect(summary).toContain(`Pages directory: \`${DIRECTORY}\``);
		expect(summary).toContain(
			`When checking the first turn, read \`${TURN_PAGE.path}\``,
		);
		expect(summary).not.toContain(
			`When checking build log, read \`${ENTRY_PAGE.path}\``,
		);
	});

	it("renders Windows backslash and $& paths safely in both Pages and context_edit", () => {
		const winDir = "C:\\Users\\Charles Liu\\.pi\\agent\\$&\\pages\\s1";
		const winTurn: ArchivedPage = {
			...TURN_PAGE,
			path: `${winDir}\\turn-e0-aaaa.md`,
		};
		const winEntry: ArchivedPage = {
			...ENTRY_PAGE,
			path: `${winDir}\\entry-e17-bbbb.md`,
		};
		const draft = buildDraft({
			config: configWith(),
			plan: PLAN,
			summary: SUMMARY,
			pages: {
				directory: winDir,
				pages: [winTurn, winEntry],
				byEntry: new Map([
					["e0", winTurn],
					["e17", winEntry],
				]),
			},
			notes: NOTES,
		});

		expect(draft.summary).toContain(
			"Pages directory: `C:/Users/Charles Liu/.pi/agent/$&/pages/s1`",
		);
		expect(draft.summary).toContain(
			"When checking the first turn, read `C:/Users/Charles Liu/.pi/agent/$&/pages/s1/turn-e0-aaaa.md`",
		);
		expect(draft.contextEdits[0]?.replacement).toBe(
			"The build log of the failing run.\nRaw output: `C:/Users/Charles Liu/.pi/agent/$&/pages/s1/entry-e17-bbbb.md`",
		);
	});

	it("adds no Pages block when nothing was archived", () => {
		const draft = buildDraft({
			config: configWith(),
			plan: { ...PLAN, edits: [] },
			summary: SUMMARY,
			pages: { directory: DIRECTORY, pages: [], byEntry: new Map() },
		});

		expect(draft.summary).toBe(SUMMARY);
		expect(draft.details).toEqual({ directory: DIRECTORY, pages: [] });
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
				pages: { directory: DIRECTORY, pages: [], byEntry: new Map() },
			}),
		).toThrow(/e17/);
	});
});
