import { SessionManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import {
	type ArchivedEntry,
	buildArchive,
	renderReadback,
	selectRetainedUsers,
	visibleEntries,
} from "../../src/archive/index.ts";
import { appendAssistant, appendToolResult, appendUser } from "../helpers.ts";

describe("archive rendering", () => {
	it("keeps original branch messages, strips thinking and respects the cut", () => {
		const manager = SessionManager.inMemory();
		const u1 = appendUser(manager, "first request");
		appendAssistant(manager, [
			{ type: "thinking", thinking: "secret reasoning" },
			{ type: "text", text: "visible answer" },
			{
				type: "toolCall",
				id: "call-1",
				name: "read",
				arguments: { path: "a.txt" },
			},
		]);
		appendToolResult(manager, "call-1", "read", "tool output text");
		const u2 = appendUser(manager, "second request");
		const cut = appendAssistant(manager, [
			{ type: "text", text: "recent answer" },
		]);
		const branch = manager.getBranch();

		const visible = visibleEntries(branch, false);
		expect(visible.map((entry) => entry.id)).toContain(u1);
		expect(visible.map((entry) => entry.id)).toContain(u2);
		expect(visible.map((entry) => entry.text).join("\n")).not.toContain(
			"secret reasoning",
		);

		const built = buildArchive(branch, cut, {
			stripThinking: true,
			userTokens: 100,
			userTotalTokens: 100,
		});
		expect(built.entries.some((entry) => entry.id === cut)).toBe(false);
		expect(built.text).toContain("visible answer");
		expect(built.text).toContain("tool output text");
		expect(built.text).toContain("first request");
		expect(built.text).toContain("second request");
		expect(built.text).not.toContain("secret reasoning");
		expect(built.retainedUsers).toEqual([
			{ id: u1, text: "first request", truncated: false },
			{ id: u2, text: "second request", truncated: false },
		]);

		const withThinking = visibleEntries(branch, true);
		expect(
			withThinking.find((entry) => entry.role === "assistant")?.text,
		).toContain("secret reasoning");
	});

	it("uses the latest branch edit even when it follows the cut, without mutating the transcript", () => {
		const manager = SessionManager.inMemory();
		const user = appendUser(manager, "outdated");
		const hidden = appendUser(manager, "omitted");
		const tool = appendToolResult(manager, "id", "read", "private");
		const custom = manager.appendCustomMessageEntry("note", "internal", true);
		const cut = appendUser(manager, "recent");
		manager.appendContextEdit(user, { content: "intermediate" });
		manager.appendContextEdit(user, { content: "corrected" });
		manager.appendContextEdit(hidden, null);
		manager.appendContextEdit(tool, { content: "redacted" });
		manager.appendContextEdit(custom, null);
		const options = {
			stripThinking: true,
			userTokens: 100,
			userTotalTokens: 100,
		};
		const built = buildArchive(manager.getBranch(), cut, options);
		expect(built.entries.map((e) => e.text)).toEqual(["corrected", "redacted"]);
		expect(built.retainedUsers).toEqual([
			{ id: user, text: "corrected", truncated: false },
		]);
		expect(built.text).not.toMatch(
			/outdated|intermediate|omitted|private|internal|recent/,
		);
		manager.branch(cut);
		expect(
			buildArchive(manager.getBranch(), cut, options).entries.map(
				(e) => e.text,
			),
		).toEqual(["outdated", "omitted", "private", "internal"]);
	});

	it("preserves shell output and empty tool failures, excluding private commands and system text", () => {
		const manager = SessionManager.inMemory();
		manager.appendMessage({
			role: "system",
			content: "private prompt",
			timestamp: 1,
		});
		for (const excludeFromContext of [false, true]) {
			manager.appendMessage({
				role: "bashExecution",
				command: excludeFromContext ? "private command" : "check",
				output: excludeFromContext ? "private output" : "diagnostic",
				exitCode: 1,
				cancelled: false,
				truncated: true,
				fullOutputPath: "log.txt",
				excludeFromContext,
				timestamp: 2,
			});
		}
		appendToolResult(manager, "failed", "read", "", true);
		const cut = appendUser(manager, "recent");
		const { text } = buildArchive(manager.getBranch(), cut, {
			stripThinking: true,
			userTokens: 0,
			userTotalTokens: 0,
		});
		expect(text).toContain("$ check\ndiagnostic");
		expect(text).toContain("log.txt");
		expect(text).toContain("exit=1, truncated");
		expect(text).toContain("tool result (read, call=failed, error)");
		expect(text).not.toContain("private");
	});

	it("marks a truncated request even when its budget cannot fit the inline marker", () => {
		const manager = SessionManager.inMemory();
		appendUser(manager, "allow only after review");
		const users = selectRetainedUsers(
			visibleEntries(manager.getBranch(), false),
			1,
			1,
		);
		expect(users[0]?.text.length).toBeLessThanOrEqual(4);
		expect(renderReadback("archive.md", users, 1)).toContain(
			"[truncated; see archive]",
		);
	});

	it("selects newest user requests within per-message and total budgets", () => {
		const users: ArchivedEntry[] = [
			{ id: "u1", index: 0, role: "user", kind: "user", text: "a".repeat(20) },
			{ id: "u2", index: 1, role: "user", kind: "user", text: "b".repeat(16) },
			{ id: "u3", index: 2, role: "user", kind: "user", text: "c".repeat(20) },
		];
		expect(selectRetainedUsers(users, 5, 10)).toEqual([
			{ id: "u2", text: "b".repeat(16), truncated: false },
			{ id: "u3", text: "c".repeat(20), truncated: false },
		]);

		const big: ArchivedEntry[] = [
			{
				id: "u1",
				index: 0,
				role: "user",
				kind: "user",
				text: "x".repeat(200),
			},
		];
		const truncated = selectRetainedUsers(big, 10, 100);
		expect(truncated).toHaveLength(1);
		const first = truncated[0];
		expect(first?.truncated).toBe(true);
		expect(first?.text.length).toBeLessThanOrEqual(40);
		expect(first?.text).toContain("[truncated; see archive]");
		expect(selectRetainedUsers(users, 0, 10)).toEqual([]);
	});

	it("renders a deterministic readback with the archive path", () => {
		const readback = renderReadback(
			"C:\\tmp\\archive\\archive.md",
			[{ id: "u1", text: "keep this decision", truncated: false }],
			3,
		);
		expect(readback).toContain("## Readback");
		expect(readback).toContain("C:/tmp/archive/archive.md");
		expect(readback).toContain("Archived entries: 3.");
		expect(readback).toContain("### [u1]");
		expect(readback).toContain("keep this decision");
	});

	it("throws for an unknown cut entry", () => {
		const manager = SessionManager.inMemory();
		appendUser(manager, "hello");
		expect(() =>
			buildArchive(manager.getBranch(), "missing", {
				stripThinking: true,
				userTokens: 10,
				userTotalTokens: 10,
			}),
		).toThrow(/Unknown compaction cut/);
	});
});
