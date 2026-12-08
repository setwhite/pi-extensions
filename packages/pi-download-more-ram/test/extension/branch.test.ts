import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import {
	estimateTokens,
	readBranch,
	renderMessage,
} from "../../src/extension/branch.ts";
import { stripSummaryShell } from "../../src/extension/text.ts";

function entryBase(id: string, parentId: string | null = null) {
	return { id, parentId, timestamp: "2026-01-01T00:00:00.000Z" };
}

function messageEntry(
	id: string,
	role: string,
	content: unknown,
	extra: Record<string, unknown> = {},
): SessionEntry {
	return {
		...entryBase(id),
		type: "message",
		message: { role, content, timestamp: 0, ...extra },
	} as unknown as SessionEntry;
}

function compactionEntry(
	id: string,
	firstKeptEntryId: string,
	summary: string,
): SessionEntry {
	return {
		...entryBase(id),
		type: "compaction",
		firstKeptEntryId,
		summary,
		tokensBefore: 1000,
	} as unknown as SessionEntry;
}

function contextEditEntry(
	id: string,
	targetId: string,
	replacement: { content: unknown } | null,
): SessionEntry {
	return {
		...entryBase(id),
		type: "context_edit",
		targetId,
		replacement,
	} as unknown as SessionEntry;
}

describe("estimateTokens", () => {
	it("estimates four ASCII characters per token", () => {
		expect(estimateTokens("abcd")).toBe(1);
		expect(estimateTokens("x".repeat(400))).toBe(100);
	});

	it("estimates one token per CJK character", () => {
		expect(estimateTokens("测试一下")).toBe(4);
	});

	it("mixes both scripts", () => {
		expect(estimateTokens("测试abcd")).toBe(3);
	});

	it("counts an empty text as zero", () => {
		expect(estimateTokens("")).toBe(0);
	});
});

describe("readBranch projection", () => {
	it("extracts the latest compaction summary and strips template shells", () => {
		const entries: SessionEntry[] = [
			messageEntry("e0", "user", "old question"),
			compactionEntry("c1", "e1", "## Facts\n- stale summary"),
			messageEntry("e1", "user", "kept before c2"),
			compactionEntry(
				"c2",
				"e1",
				[
					"Archived session history; raw pages are on disk. If this conflicts with workspace files or project rules, follow the files and rules.",
					"",
					"## Facts",
					"- migrated auth middleware",
					"",
					"## Open",
					"- add retry test",
					"",
					"## Pages",
					"Pages directory: `C:/agent/pages/s1`",
					"When checking auth, read `C:/agent/pages/s1/turn-e0.md`",
					"",
					"## Workspace",
					" M src/auth.ts",
					"",
					"## Git status",
					" M src/auth.ts",
				].join("\n"),
			),
			messageEntry("e2", "assistant", "after c2"),
		];

		const projected = readBranch(entries);

		expect(projected.previousSummary).toBe(
			"## Facts\n- migrated auth middleware\n\n## Open\n- add retry test",
		);
		expect(projected.messages.map((m) => m.id)).toEqual(["e1", "e2"]);
	});

	it("strips a custom archiveNotice when provided", () => {
		const entries: SessionEntry[] = [
			compactionEntry(
				"c1",
				"c1",
				"Custom archive banner.\n\n## Facts\n- custom fact",
			),
			messageEntry("e1", "user", "hello"),
		];

		const projected = readBranch(entries, {
			archiveNotice: "Custom archive banner.",
		});

		expect(projected.previousSummary).toBe("## Facts\n- custom fact");
	});

	it("strips a multiline custom archiveNotice in stripSummaryShell and secondary compaction", () => {
		const multiNotice = "Custom archive line 1.\nCustom archive line 2.";
		const summary = [
			"Custom archive line 1.\r\nCustom archive line 2.",
			"",
			"## Facts",
			"- fact 1",
			"",
			"## Pages",
			"Pages directory: `C:/agent/pages/s1`",
		].join("\r\n");

		expect(stripSummaryShell(summary, multiNotice)).toBe("## Facts\n- fact 1");

		const entries: SessionEntry[] = [
			compactionEntry("c1", "e1", summary),
			messageEntry("e1", "user", "next turn"),
		];
		const projected = readBranch(entries, { archiveNotice: multiNotice });

		expect(projected.previousSummary).toBe("## Facts\n- fact 1");
		expect(projected.previousSummary).not.toContain("Custom archive line 1.");
		expect(projected.previousSummary).not.toContain("Custom archive line 2.");
	});

	it("slices like pi buildContextEntries: skips pre-kept entries, system messages before compaction, and handles firstKeptEntryId === compaction.id", () => {
		const entries: SessionEntry[] = [
			messageEntry("e0", "user", "dropped"),
			messageEntry("e1", "user", "kept user"),
			messageEntry("sys1", "system", "system snapshot"),
			messageEntry("e2", "assistant", "kept assistant"),
			compactionEntry("c1", "e1", "## Facts\n- summary"),
			messageEntry("e3", "user", "after compaction"),
		];

		const withKept = readBranch(entries);
		expect(withKept.messages.map((m) => m.id)).toEqual(["e1", "e2", "e3"]);

		const selfKept = readBranch([
			messageEntry("e0", "user", "dropped 0"),
			messageEntry("e1", "assistant", "dropped 1"),
			compactionEntry("c1", "c1", "## Facts\n- all before compacted"),
			messageEntry("e2", "user", "only after"),
		]);
		expect(selfKept.messages.map((m) => m.id)).toEqual(["e2"]);
		expect(selfKept.previousSummary).toBe("## Facts\n- all before compacted");
	});

	it("applies active context_edits in order: null omits target, non-null replaces content and recomputes tokens", () => {
		const entries: SessionEntry[] = [
			messageEntry("e0", "user", "old"),
			messageEntry("e1", "user", "kept prompt"),
			messageEntry(
				"e2",
				"toolResult",
				[{ type: "text", text: "x".repeat(400) }],
				{
					toolName: "bash",
				},
			),
			messageEntry(
				"e3",
				"toolResult",
				[{ type: "text", text: "y".repeat(400) }],
				{
					toolName: "read_file",
				},
			),
			contextEditEntry("ce1", "e2", {
				content: [{ type: "text", text: "first edit" }],
			}),
			compactionEntry("c1", "e1", "## Facts\n- summary"),
			contextEditEntry("ce2", "e2", {
				content: [{ type: "text", text: "abcd" }],
			}),
			contextEditEntry("ce3", "e3", null),
		];

		const projected = readBranch(entries);

		expect(projected.messages.map((m) => m.id)).toEqual(["e1", "e2"]);
		expect(projected.messages[1]?.text).toBe("abcd");
		expect(projected.messages[1]?.tokens).toBe(1);
	});

	it("extracts text, toolCall summaries with toolNames, custom_message, and branch_summary", () => {
		const entries: SessionEntry[] = [
			messageEntry("e1", "user", "check status"),
			messageEntry("e2", "assistant", [
				{ type: "thinking", thinking: "hidden thoughts" },
				{ type: "text", text: "Inspecting repo." },
				{
					type: "toolCall",
					id: "tc1",
					name: "bash",
					arguments: { command: "git status" },
				},
				{
					type: "toolCall",
					id: "tc2",
					name: "read_file",
					arguments: { path: "src/index.ts" },
				},
			]),
			messageEntry("e3", "toolResult", [{ type: "text", text: "clean" }], {
				toolName: "bash",
			}),
			{
				...entryBase("e4"),
				type: "custom_message",
				customType: "notice",
				content: [{ type: "text", text: "custom injected text" }],
				display: true,
			} as unknown as SessionEntry,
			{
				...entryBase("e5"),
				type: "branch_summary",
				fromId: "old-leaf",
				summary: "Summary from earlier branch",
			} as unknown as SessionEntry,
			{
				...entryBase("e6"),
				type: "model_change",
				provider: "fake",
				modelId: "m1",
			} as unknown as SessionEntry,
		];

		const projected = readBranch(entries);

		expect(projected.messages.map((m) => m.id)).toEqual([
			"e1",
			"e2",
			"e3",
			"e4",
			"e5",
		]);
		expect(projected.messages[1]?.text).toContain("Inspecting repo.");
		expect(projected.messages[1]?.text).toContain("[toolCall: bash]");
		expect(projected.messages[1]?.text).toContain("git status");
		expect(projected.messages[1]?.text).toContain("[toolCall: read_file]");
		expect(projected.messages[1]?.text).not.toContain("hidden thoughts");
		expect(projected.messages[1]?.toolNames).toEqual(["bash", "read_file"]);
		expect(projected.messages[2]?.toolNames).toEqual(["bash"]);
		expect(projected.messages[3]?.text).toBe("custom injected text");
		expect(projected.messages[3]?.role).toBe("user");
		expect(projected.messages[4]?.text).toBe("Summary from earlier branch");
		expect(projected.messages[4]?.role).toBe("assistant");
	});

	it("separates pure text from cold-page header rendering", () => {
		const entries: SessionEntry[] = [
			messageEntry("e1", "user", "pure body"),
			messageEntry("e2", "assistant", [
				{ type: "thinking", thinking: "only thinking" },
			]),
		];

		const projected = readBranch(entries);
		const [first, second] = projected.messages;

		expect(first?.text).toBe("pure body");
		expect(first?.text).not.toContain("## user");
		expect(first ? renderMessage(first) : "").toBe("## user e1\n\npure body");
		expect(second?.text).toBe("");
		expect(second ? renderMessage(second) : "x").toBe("");
	});
});
