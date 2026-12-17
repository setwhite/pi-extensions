import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { AgentBeforeSettleEventResult } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import { pagePathFor } from "../../src/pages/index.ts";
import { append, prepared, setup } from "./host.ts";
import {
	answer,
	endTurn,
	finishPrewarm,
	pendingAnswer,
	settleCompaction,
	startPrewarm,
} from "./prewarm.ts";

describe("agent_before_settle", () => {
	async function offloadInFlight(signal?: AbortSignal, waitMs = 5_000) {
		const { manager, host, pagesDir, configPath } = await setup({
			signal,
			tokens: 1_100,
			hotZone: 250,
			prewarm: { waitMs },
			tools: {
				maxOutputTokens: 100,
				hotZoneTokens: 250,
				minSavingsTokens: 200,
				targetTokens: 900,
			},
		});
		append(manager, [
			{ kind: "user", tokens: 30 },
			{ kind: "assistant", tokens: 0, toolCall: "a" },
			{ kind: "tool", tokens: 400, toolCallId: "a" },
			{ kind: "user", tokens: 30 },
			{ kind: "assistant", tokens: 30 },
		]);
		let release!: () => void;
		let cancel!: () => void;
		const gate = new Promise<void>((resolve, reject) => {
			release = resolve;
			cancel = () => reject(new DOMException("Cancelled", "AbortError"));
		});
		const stream = vi.fn(() =>
			answer("p001 运行测试\no1 测试失败的调用栈", gate),
		);
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await startPrewarm(host);
		const pending = endTurn(host);
		return { host, pagesDir, pending, release, cancel, stream };
	}

	it("waits only for the Level-1 hints in flight and commits the returned text", async () => {
		const { host, pagesDir, pending, release, stream } =
			await offloadInFlight();
		await vi.waitFor(() =>
			expect(host.progress.at(-1)).toContain("Waiting for tool hints"),
		);
		expect(existsSync(pagesDir)).toBe(false);
		release();
		const [result] = (await pending) as [AgentBeforeSettleEventResult];
		expect(result.entries?.map((entry) => entry.type)).toEqual([
			"context_edit",
		]);
		expect(JSON.stringify(result)).toContain("测试失败的调用栈");
		expect(stream).toHaveBeenCalledTimes(1);
	});

	it("uses a local description on Level-1 timeout without a second request", async () => {
		const { host, pending, release, stream } = await offloadInFlight(
			undefined,
			10,
		);
		const [result] = (await pending) as [AgentBeforeSettleEventResult];
		release();
		expect(JSON.stringify(result)).toContain("When checking pnpm test, read");
		expect(host.notifications).toMatchObject([
			{
				type: "warning",
				message: expect.stringContaining("tool hints timed out"),
			},
		]);
		expect(stream).toHaveBeenCalledTimes(1);
	});

	it.each(["abort", "switch", "provider abort"])(
		"leaves no Level-1 files or edits on %s while waiting",
		async (interrupt) => {
			const abort = new AbortController();
			const { host, pagesDir, pending, release, cancel } =
				await offloadInFlight(abort.signal);
			await vi.waitFor(() =>
				expect(host.progress.at(-1)).toContain("Waiting for tool hints"),
			);
			if (interrupt === "abort") abort.abort();
			else if (interrupt === "provider abort") cancel();
			else await host.fire("session_before_switch", { reason: "new" });
			expect(await pending).toEqual([undefined]);
			release();
			expect(host.notifications).toEqual([]);
			expect(host.records).toEqual([]);
			expect(existsSync(pagesDir)).toBe(false);
		},
	);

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

	it("stores offloaded hot-zone tools under tools/<toolName>/<hash8>.md without consuming page numbers", async () => {
		const { manager, host, configPath, pagesDir } = await setup();
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1", fill: "a" },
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
			{ kind: "tool", tokens: 300, toolCallId: "call-2", fill: "b" },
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
		expect(path).toMatch(/\/tools\/bash\/[0-9a-f]{8}\.md$/);
		expect(basename(path ?? "")).not.toMatch(/^p\d+-/);
	});

	it("writes distinct content-addressed tool files for distinct oversized results and deduplicates identical ones", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 1_200,
		});
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1", fill: "a" },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-2" },
			{ kind: "tool", tokens: 300, toolCallId: "call-2", fill: "b" },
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
		expect(paths?.[0]).toMatch(/\/tools\/bash\/[0-9a-f]{8}\.md$/);
		expect(paths?.[1]).toMatch(/\/tools\/bash\/[0-9a-f]{8}\.md$/);
		expect(paths?.[0]).not.toBe(paths?.[1]);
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

	it("does not wait for unrelated pages and uses bounded tool evidence without interpreting template syntax", async () => {
		const { manager, host, configPath } = await setup({
			tokens: 1100,
			hotZone: 200,
			prewarm: { waitMs: 50 },
			tools: {
				maxOutputTokens: 100,
				hotZoneTokens: 200,
				minSavingsTokens: 200,
				targetTokens: 900,
			},
		});
		append(manager, [
			{ kind: "user", tokens: 50 },
			{ kind: "assistant", tokens: 30 },
			{ kind: "user", tokens: 40 },
		]);
		createWiring({ configPath, prewarm: { stream: pendingAnswer } })(host.api);
		await startPrewarm(host);
		const evidence = `Failed {path} $& ${"🚫".repeat(55)}`;
		append(manager, [
			{
				kind: "assistant",
				tokens: 0,
				toolCallInput: {
					id: "c",
					name: "codemode",
					arguments: { code: "doWork()" },
				},
			},
			{
				kind: "tool",
				tokens: 10,
				toolName: "codemode",
				toolCallId: "c",
				fill: `Script completed\nWall time 1s\nOutput:\n==> text\nAPI_KEY=private\n${evidence}\n`,
			},
			{ kind: "user", tokens: 30 },
			{ kind: "assistant", tokens: 30 },
		]);
		const [result] = (await endTurn(host)) as [AgentBeforeSettleEventResult];
		const edit = result.entries?.[0];
		expect(edit?.type).toBe("context_edit");
		const pointer = JSON.stringify(edit);
		expect(pointer).toContain(
			`When checking ${Array.from(evidence).slice(0, 60).join("")}, read`,
		);
		expect(pointer).not.toContain("private");
		expect(host.progress.join(" ")).not.toContain("Waiting");
		expect(host.notifications).toEqual([]);
	});

	it("runs Level-1 tool offload (both input and output) with prewarm hints without compacting dialogue, and stays /tree-friendly", async () => {
		const { manager, host, configPath } = await setup({
			tokens: 1_100,
			hotZone: 300,
			tools: {
				enabled: true,
				maxInputTokens: 100,
				maxOutputTokens: 100,
				hotZoneTokens: 300,
				minSavingsTokens: 400,
				targetTokens: 700,
				editInputs: true,
			},
		});
		const ids = append(manager, [
			{ kind: "user", tokens: 50 },
			{
				kind: "assistant",
				tokens: 20,
				thinking: "keep thinking intact",
				thinkingSignature: "sig-keep",
				toolCallInput: {
					id: "w-1",
					name: "write",
					arguments: { path: "src/app.ts", content: "c".repeat(1_200) },
				},
			},
			{ kind: "tool", tokens: 300, toolCallId: "w-1", toolName: "write" },
			{ kind: "user", tokens: 50 },
			{ kind: "assistant", tokens: 50 },
		]);
		const branchPoint = ids.at(-1) ?? "";
		const stream = (() =>
			answer(
				"p001 写入应用源码\no1 src/app.ts 完整初始实现\no2 write 返回详情",
			)) as never;
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
		const [result] = (await endTurn(host)) as [AgentBeforeSettleEventResult];

		// 纯一级：只有 context_edit，不写 compaction，对话全文保留。
		expect(result?.entries?.map((entry) => entry.type)).toEqual([
			"context_edit",
			"context_edit",
		]);
		const [inputEdit, outputEdit] = result?.entries ?? [];
		if (
			inputEdit?.type !== "context_edit" ||
			inputEdit.replacement === null ||
			outputEdit?.type !== "context_edit" ||
			outputEdit.replacement === null
		) {
			throw new Error("missing Level-1 edits");
		}
		expect(inputEdit.targetId).toBe(ids[1]);
		expect(outputEdit.targetId).toBe(ids[2]);
		const assistantBlocks = inputEdit.replacement.content as {
			type: string;
			thinkingSignature?: string;
			arguments?: Record<string, unknown>;
		}[];
		expect(assistantBlocks[0]).toMatchObject({
			type: "thinking",
			thinkingSignature: "sig-keep",
		});
		const writeArgs = assistantBlocks[2]?.arguments;
		expect(writeArgs?.path).toBe("src/app.ts");
		expect(String(writeArgs?.content)).toContain("src/app.ts 完整初始实现");
		expect(String(writeArgs?.content)).toMatch(
			/\/tools\/write\/[0-9a-f]{8}\.md/,
		);

		const inputPath = /read `([^`]+)`/.exec(String(writeArgs?.content))?.[1];
		expect(existsSync(inputPath ?? "")).toBe(true);
		expect(await readFile(inputPath ?? "", "utf8")).toContain("c".repeat(100));

		// 模拟宿主提交 context_edit 并在下一轮开始时确认。
		manager.appendContextEdit(inputEdit.targetId, inputEdit.replacement);
		manager.appendContextEdit(outputEdit.targetId, outputEdit.replacement);
		await host.fire("turn_start");
		expect(host.progress.at(-1)).toMatch(
			/^Compact · Offloaded 2 tools · freed /,
		);

		// /tree 回到分叉点前，context_edit 自动失效，原文无损还原。
		manager.branch(branchPoint);
		const restored = manager.buildSessionProjection();
		const assistantMsg = restored.messages.find((m) => m.role === "assistant");
		expect(JSON.stringify(assistantMsg)).toContain("c".repeat(1_200));
	});

	it("skips Level 1 when savings are insufficient, strips thinking and big tools from cold pages, and respects ui.notices=false", async () => {
		const { manager, host, configPath } = await setup({
			tokens: 1_100,
			hotZone: 250,
			minPageTokens: 200,
			tools: {
				enabled: true,
				maxInputTokens: 100,
				maxOutputTokens: 100,
				hotZoneTokens: 250,
				minSavingsTokens: 900,
				targetTokens: 200,
			},
			ui: { notices: false },
		});
		append(manager, [
			{ kind: "user", tokens: 40 },
			{
				kind: "assistant",
				tokens: 20,
				thinking: "SECRET_INTERNAL_MONOLOGUE",
				toolCallInput: {
					id: "w-1",
					name: "write",
					arguments: { path: "src/big.ts", content: "Z".repeat(1_000) },
				},
			},
			{
				kind: "tool",
				tokens: 200,
				toolCallId: "w-1",
				toolName: "write",
				fill: "Q",
			},
			{ kind: "user", tokens: 40 },
			{ kind: "assistant", tokens: 40 },
		]);
		createWiring({
			configPath,
			prewarm: {
				stream: () =>
					answer("p001 写入大文件\no1 模块完整实现\no2 写入结果与字节数"),
			},
		})(host.api);
		await finishPrewarm(host);
		const compaction = await settleCompaction(host);
		const details = compaction.details as {
			pages: { path: string }[];
			toolFiles?: string[];
		};
		const coldPage = await readFile(details.pages[0]?.path ?? "", "utf8");
		expect(coldPage).toContain("模块完整实现");
		expect(coldPage).toContain("写入结果与字节数");
		const hash = createHash("sha256")
			.update(coldPage)
			.digest("hex")
			.slice(0, 8);
		expect(details.pages[0]?.path).toContain(`-${hash}.md`);
		expect(compaction.summary).toContain(
			basename(details.pages[0]?.path ?? ""),
		);
		expect(coldPage).not.toContain("SECRET_INTERNAL_MONOLOGUE");
		expect(coldPage).not.toContain("Z".repeat(200));
		expect(coldPage).not.toContain("Q".repeat(200));
		expect(coldPage).toMatch(/\/tools\/write\/[0-9a-f]{8}\.md/);
		expect(details.toolFiles?.length).toBeGreaterThanOrEqual(2);
		for (const rel of details.toolFiles ?? []) {
			const sessionDir = join(details.pages[0]?.path ?? "", "..", "..");
			expect(existsSync(join(sessionDir, rel))).toBe(true);
		}
		expect(host.progress).toEqual([]);
	});
});
