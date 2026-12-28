import { SessionManager } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import {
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
		expect(built.readback.users).toMatchObject([
			{ id: u1, text: "first request", truncated: false },
			{ id: u2, text: "second request", truncated: false },
		]);
		const lines = built.text.split("\n");
		for (const { id, line } of built.readback.users)
			expect(lines[line - 1]).toBe(`## [${id}] user`);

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
		expect(built.readback.users).toMatchObject([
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
		const users = selectRetainedUsers(
			[{ id: "u", line: 5, text: "allow only after review" }],
			1,
			1,
		);
		expect(users[0]?.text.length).toBeLessThanOrEqual(4);
		expect(
			renderReadback("archive.md", {
				users,
				omittedUsers: 0,
				changedFiles: [],
			}),
		).toContain("[truncated; see archive]");
	});

	it("selects newest user requests within per-message and total budgets", () => {
		const user = (id: string, text: string) => ({ id, line: 1, text });
		const users = [
			user("u1", "a".repeat(20)),
			user("u2", "b".repeat(16)),
			user("u3", "c".repeat(20)),
		];
		expect(selectRetainedUsers(users, 5, 10).map((u) => u.id)).toEqual([
			"u2",
			"u3",
		]);
		expect(selectRetainedUsers(users, 0, 10)).toEqual([]);

		// 一段长粘贴只截自己，不能把更早的约束挤掉。
		const pasted = selectRetainedUsers(
			[user("rule", "never touch prod"), user("log", "x".repeat(900))],
			100,
			200,
		);
		expect(pasted.map((u) => u.truncated)).toEqual([false, true]);
		expect(pasted[1]?.text.length).toBeLessThanOrEqual(400);
		expect(pasted[1]?.text).toContain("[truncated; see archive]");
	});

	it("lists files changed by successful calls, including nested ones", () => {
		const manager = SessionManager.inMemory();
		const call = (id: string, name: string, path: string) => ({
			type: "toolCall",
			id,
			name,
			arguments: { path },
		});
		appendAssistant(manager, [
			call("1", "edit", "a.ts"),
			call("2", "edit", "failed.ts"),
			call("3", "read", "read.ts"),
			call("4", "codemode", ""),
		]);
		appendToolResult(manager, "1", "edit", "ok");
		appendToolResult(manager, "2", "edit", "no match", true);
		appendToolResult(manager, "3", "read", "text");
		appendToolResult(manager, "4", "codemode", "done", false, {
			complete: true,
			calls: [
				{ id: "4/1", name: "write", arguments: { path: "b.ts" }, status: "ok" },
				{ id: "4/2", name: "edit", arguments: { path: "c" }, status: "error" },
			],
		});
		const cut = appendUser(manager, "recent");
		const { readback } = buildArchive(manager.getBranch(), cut, {
			stripThinking: true,
			userTokens: 10,
			userTotalTokens: 10,
		});
		expect(readback.changedFiles).toEqual(["a.ts", "b.ts"]);
	});

	it("keeps line breaks in tool arguments so the archive can be searched by line", () => {
		const manager = SessionManager.inMemory();
		appendAssistant(manager, [
			{
				type: "toolCall",
				id: "1",
				name: "edit",
				arguments: {
					path: "a.ts",
					edits: [{ oldText: "one\ntwo", newText: "" }],
					dry: false,
				},
			},
		]);
		const cut = appendUser(manager, "recent");
		const { text } = buildArchive(manager.getBranch(), cut, {
			stripThinking: true,
			userTokens: 0,
			userTotalTokens: 0,
		});
		expect(text).toContain(
			"tool call edit (id=1)\npath: a.ts\nedits[0].oldText:\none\ntwo\nedits[0].newText: \ndry: false",
		);
	});

	it("renders a deterministic readback with the archive path", () => {
		const readback = renderReadback("C:\\tmp\\archive\\archive.md", {
			users: [
				{ id: "u1", line: 42, text: "keep this decision", truncated: false },
			],
			omittedUsers: 2,
			changedFiles: Array.from({ length: 41 }, (_, i) => `f${i}.ts`),
		});
		expect(readback).toContain("C:/tmp/archive/archive.md");
		expect(readback).toContain("[L42] keep this decision");
		expect(readback).toContain("2 older requests omitted");
		expect(readback).toContain("- f40.ts\n(1 earlier files omitted)");
		expect(readback).not.toContain("- f0.ts\n");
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
