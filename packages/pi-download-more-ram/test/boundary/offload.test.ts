import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { AgentBeforeSettleEventResult } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { createWiring } from "../../src/index.ts";
import { pagePathFor } from "../../src/pages/index.ts";
import { append, prepared, setup } from "./host.ts";

describe("agent_before_settle", () => {
	it("replaces an oversized hot-zone tool result with one pointer and writes its page", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(result?.entries).toHaveLength(2);
		const edit = result?.entries?.[0];
		expect(edit).toMatchObject({
			type: "context_edit",
			targetId: ids[4],
		});
		if (edit?.type !== "context_edit" || edit.replacement === null) {
			throw new Error("missing context edit");
		}
		const text = edit.replacement.content;
		expect(Array.isArray(text)).toBe(true);
		const pointer = Array.isArray(text) ? text[0] : undefined;
		expect(pointer).toMatchObject({ type: "text" });
		if (pointer?.type !== "text") throw new Error("missing pointer text");
		expect(pointer.text).toContain("When checking pnpm test, read `");
		expect(pointer.text).toContain("/");
		expect(pointer.text).not.toContain("\\");
		const path = /read `([^`]+)`/.exec(pointer.text)?.[1];
		expect(path).toBeDefined();
		expect(existsSync(path ?? "")).toBe(true);
		expect(await readFile(path ?? "", "utf8")).toContain("y".repeat(40));
	});

	it("shrinks the hot zone when a pointer in the actual pages directory would exceed the watermark", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 1_500,
			pageDirParts: [
				"long-directory".repeat(10),
				"another-directory".repeat(10),
			],
		});
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 850 },
		]);
		const path = await pagePathFor(
			{
				number: 2,
				from: 3,
				to: 5,
				task: "",
				turns: [],
				tokens: 300,
				bytes: 1_200,
			},
			{
				dir: pagesDir,
				sessionId: manager.getSessionId(),
				branchLeafId: ids[4] ?? "",
			},
		);
		const artifact = prepared(pagesDir, {
			pages: [{ number: 2, from: 3, to: 5, task: "", path }],
			summary: "summary",
		});
		createWiring({ configPath, prepared: () => artifact })(host.api);

		const [result] = await host.fire("agent_before_settle", {
			outcome: "completed",
		});

		expect(result).toMatchObject({
			entries: [{ type: "compaction", firstKeptEntryId: ids[5] }],
		});
	});

	it("continues page numbers after a compaction moves the leaf", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [first] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];
		const edit = first?.entries?.find((entry) => entry.type === "context_edit");
		const compaction = first?.entries?.find(
			(entry) => entry.type === "compaction",
		);
		if (edit?.type !== "context_edit" || compaction?.type !== "compaction") {
			throw new Error("missing first draft");
		}
		manager.appendContextEdit(edit.targetId, edit.replacement);
		manager.appendCompaction(
			compaction.summary,
			compaction.firstKeptEntryId,
			1_000,
			compaction.details,
			true,
			compaction.usage,
		);

		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-2" },
			{ kind: "tool", tokens: 300, toolCallId: "call-2" },
			{ kind: "assistant", tokens: 100 },
		]);
		const [second] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];
		const secondEdit = second?.entries?.find(
			(entry) => entry.type === "context_edit",
		);
		if (
			secondEdit?.type !== "context_edit" ||
			secondEdit.replacement === null
		) {
			throw new Error("missing second context edit");
		}
		const text = secondEdit.replacement.content;
		const pointer = Array.isArray(text) ? text[0] : undefined;
		if (pointer?.type !== "text") throw new Error("missing pointer text");
		const path = /read `([^`]+)`/.exec(pointer.text)?.[1];
		expect(basename(path ?? "")).toMatch(/^p003-/);
	});

	it("writes one page per oversized tool result and numbers them in order", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 1_200,
		});
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-2" },
			{ kind: "tool", tokens: 300, toolCallId: "call-2" },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(result?.entries?.map((entry) => entry.type)).toEqual([
			"context_edit",
			"context_edit",
			"compaction",
		]);
		const edits = result?.entries?.filter(
			(entry) => entry.type === "context_edit",
		);
		expect(edits?.map((entry) => entry.targetId)).toEqual([ids[4], ids[8]]);
		const paths = edits?.map((entry) => {
			const content = entry.replacement?.content;
			const pointer = Array.isArray(content) ? content[0] : undefined;
			return pointer?.type === "text"
				? /read `([^`]+)`/.exec(pointer.text)?.[1]
				: undefined;
		});
		expect(paths?.map((path) => basename(path ?? ""))).toEqual([
			expect.stringMatching(/^p002-/),
			expect.stringMatching(/^p003-/),
		]);
	});

	it("does not replace a tool result that already has a context edit", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
		]);
		manager.appendContextEdit(ids[4] ?? "", {
			content: [{ type: "text", text: "already archived" }],
		});
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(result?.entries?.map((entry) => entry.type)).toEqual(["compaction"]);
	});
});
