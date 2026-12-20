import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { AgentBeforeSettleEventResult } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import { append, prepared, setup } from "./host.ts";
import {
	answer,
	endTurn,
	finishPrewarm,
	settleCompaction,
	startPrewarm,
} from "./prewarm.ts";

describe("tool archiving at the cold boundary", () => {
	it("does not start a tools-only request when no complete cold turn exists", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			tools: { maxOutputTokens: 100 },
		});
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
		]);
		const stream = vi.fn(() => answer("o1 测试结果"));
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await startPrewarm(host);
		expect(await endTurn(host)).toEqual([undefined]);
		expect(stream).not.toHaveBeenCalled();
		expect(existsSync(pagesDir)).toBe(false);
	});

	it("keeps oversized inputs and results in the hot zone without edits or tool files", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			tools: { maxInputTokens: 50, maxOutputTokens: 100 },
		});
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{
				kind: "assistant",
				tokens: 0,
				thinking: "plan",
				thinkingSignature: "sig",
				toolCallInput: {
					id: "call-1",
					name: "bash",
					arguments: { command: "c".repeat(400) },
				},
			},
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({ configPath, prepared: () => prepared(pagesDir) })(host.api);

		const [result] = (await host.fire("agent_before_settle", {
			outcome: "completed",
		})) as [AgentBeforeSettleEventResult];

		expect(result?.entries).toEqual([
			expect.objectContaining({ type: "compaction", firstKeptEntryId: ids[2] }),
		]);
		expect(existsSync(pagesDir)).toBe(false);
	});

	it("skips rather than shrinking the hot zone or writing pending files", async () => {
		const { manager, host, configPath, pagesDir } = await setup({
			hotZone: 1_500,
			tools: { maxOutputTokens: 100 },
		});
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 850 },
		]);
		createWiring({
			configPath,
			prewarm: { stream: () => answer("p001 初始任务") },
		})(host.api);
		await finishPrewarm(host);
		expect(await endTurn(host)).toEqual([undefined]);
		expect(
			host.notifications.some(({ message }) =>
				message.includes("still reach the watermark"),
			),
		).toBe(true);
		expect(existsSync(pagesDir)).toBe(false);
	});

	it("deduplicates identical cold outputs without consuming page numbers", async () => {
		const { manager, host, configPath } = await setup({
			hotZone: 200,
			tools: { maxOutputTokens: 100 },
		});
		append(manager, [{ kind: "user", tokens: 100 }]);
		for (const [i, fill] of ["a", "b", "a"].entries()) {
			append(manager, [
				{ kind: "assistant", tokens: 0, toolCall: String(i) },
				{ kind: "tool", tokens: 300, toolCallId: String(i), fill },
			]);
		}
		append(manager, [{ kind: "assistant", tokens: 100 }]);
		createWiring({
			configPath,
			prewarm: { stream: () => answer("p001 测试") },
		})(host.api);
		await finishPrewarm(host);
		const { details } = await settleCompaction(host);
		const { pages, toolFiles } = details as {
			pages: { path: string }[];
			toolFiles: string[];
		};
		expect(pages).toHaveLength(1);
		expect(toolFiles).toHaveLength(2);
		const page = await readFile(pages[0]?.path ?? "", "utf8");
		const paths = page.match(/\/tools\/bash\/[0-9a-f]{8}\.md/g);
		expect(paths).toHaveLength(3);
		expect(paths?.[0]).toBe(paths?.[2]);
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

	it("uses bounded cold-page tool evidence without interpreting template syntax", async () => {
		const { manager, host, configPath } = await setup({
			hotZone: 200,
			tools: { maxOutputTokens: 100 },
		});
		createWiring({
			configPath,
			prewarm: { stream: () => answer("p001 实现") },
		})(host.api);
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
		await finishPrewarm(host);
		const { details } = await settleCompaction(host);
		const { pages } = details as { pages: { path: string }[] };
		const pointer = await readFile(pages[0]?.path ?? "", "utf8");
		expect(pointer).toContain(
			`When checking ${Array.from(evidence).slice(0, 60).join("")}, read`,
		);
		expect(pointer).not.toContain("private");
	});

	it("strips thinking and big tools from cold pages and respects ui.notices=false", async () => {
		const { manager, host, configPath } = await setup({
			tokens: 1_100,
			hotZone: 250,
			minPageTokens: 200,
			tools: {
				enabled: true,
				maxInputTokens: 100,
				maxOutputTokens: 100,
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
