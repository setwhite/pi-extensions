import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { AgentBeforeSettleEventResult } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { createWiring } from "../../src/index.ts";
import { append, setup } from "./host.ts";
import {
	answer,
	endTurn,
	finishPrewarm,
	settleCompaction,
	startPrewarm,
} from "./prewarm.ts";

describe("tool archiving in cold pages", () => {
	it("distinguishes identical tool outputs by call and error flag", async () => {
		const { manager, host, configPath } = await setup({ hotZone: 200 });
		append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: ["first", "second"] },
			{ kind: "tool", tokens: 250, toolCallId: "second", isError: true },
			{ kind: "tool", tokens: 250, toolCallId: "first", isError: false },
			{ kind: "assistant", tokens: 100 },
		]);
		createWiring({
			configPath,
			prewarm: { stream: () => answer("p001 测试") },
		})(host.api);
		await finishPrewarm(host);
		const { details } = await settleCompaction(host);
		const { pages } = details as { pages: { path: string }[] };
		const page = await readFile(pages[0]?.path ?? "", "utf8");
		expect(page).toContain('call="first" bash {"command":"pnpm test"}');
		expect(page).toContain('call="second" bash {"command":"pnpm test"}');
		expect(page).toContain('call="second" isError=true');
		expect(page).toContain('call="first" isError=false');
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
		const stream = vi.fn(() =>
			answer("p001 测试\no1 结果一\no2 结果二\no3 结果一"),
		);
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await finishPrewarm(host);
		const compaction = await settleCompaction(host);
		const { details } = compaction;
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
		const { manager, host, configPath } = await setup({ hotZone: 200 });
		const ids = append(manager, [
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 100 },
			{ kind: "user", tokens: 100 },
			{ kind: "assistant", tokens: 0, toolCall: "call-1" },
			{ kind: "tool", tokens: 300, toolCallId: "call-1" },
			{ kind: "assistant", tokens: 100 },
		]);
		manager.appendContextEdit(ids[4] ?? "", {
			content: [{ type: "text", text: "already archived" }],
		});
		createWiring({
			configPath,
			prewarm: { stream: () => answer("p001 测试") },
		})(host.api);

		// 上下文编辑后投影仍有效；触发点把编辑后的条目作为冷页内容。
		const [result] = (await endTurn(host)) as [AgentBeforeSettleEventResult];

		const compaction = result?.entries?.[0];
		expect(compaction).toMatchObject({ type: "compaction" });
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		const page = (compaction as { details?: { pages?: { path: string }[] } })
			.details?.pages?.[0];
		if (page) {
			const text = await readFile(page.path, "utf8");
			expect(text).toContain("already archived");
			expect(text).not.toMatch(/\/tools\/bash\//);
		}
	});

	it("strips thinking and big tools from cold pages and respects ui.notices=false", async () => {
		const { manager, host, configPath } = await setup({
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
		const stream = vi.fn(() =>
			answer("p001 写入大文件\no1 模块完整实现\no2 写入结果与字节数"),
		);
		createWiring({ configPath, prewarm: { stream } })(host.api);
		await startPrewarm(host);
		const compaction = await settleCompaction(host);
		const details = compaction.details as {
			pages: { path: string }[];
			toolFiles?: string[];
		};
		const coldPage = await readFile(details.pages[0]?.path ?? "", "utf8");
		expect(coldPage).toContain('call="w-1" write');
		expect(coldPage).toContain('call="w-1" isError=false');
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

	it("keeps oversized tools in the hot zone without writing tool files", async () => {
		const { manager, host, configPath } = await setup({
			tokens: 1_000,
			hotZone: 700,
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
		// 最后一个完整轮次（含大工具）在热区内，只有前一冷页被归档，不生成工具文件。
		const stream = vi.fn(() => answer("p001 初始任务"));
		createWiring({ configPath, prewarm: { stream } })(host.api);

		const [result] = (await endTurn(host)) as [AgentBeforeSettleEventResult];

		const compaction = result?.entries?.[0];
		if (compaction?.type !== "compaction")
			throw new Error("missing compaction");
		expect(compaction.firstKeptEntryId).toBe(ids[2]);
		const details = compaction.details as {
			pages: { path: string }[];
			toolFiles?: string[];
		};
		expect(details.pages).toHaveLength(1);
		expect(details.toolFiles).toBeUndefined();
		const page = await readFile(details.pages[0]?.path ?? "", "utf8");
		expect(page).not.toMatch(/\/tools\//);
	});
});
