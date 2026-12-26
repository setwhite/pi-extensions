import { describe, expect, it } from "vitest";
import { estimateTokens } from "../../src/pages/index.ts";
import type { PrewarmJob } from "../../src/prewarm/index.ts";
import { workingMemory } from "../../src/prewarm/memory.ts";

type Page = PrewarmJob["pages"][number];

function page(
	number: number,
	text: string,
	options: { path?: string; part?: number; index?: number } = {},
): Page {
	const target = { dir: "/pages", sessionId: "s", branchLeafId: "l" };
	const path = options.path ?? `/pages/p${String(number).padStart(3, "0")}.md`;
	return {
		target,
		entry: {
			number,
			from: number,
			to: number,
			task: "任务",
			path,
			anchors: ["任务"],
			tools: [],
		},
		page: {
			number,
			from: number,
			to: number,
			task: "任务",
			tokens: 1,
			bytes: 1,
			turns: [
				{
					entries: [
						{
							index: options.index ?? number,
							role: "user",
							content: text,
							...(options.part === undefined ? {} : { part: options.part }),
						},
					],
				},
			],
		},
	};
}

describe("working memory", () => {
	it("keeps every compressed user request verbatim, including before a short follow-up", () => {
		const request = "第一行\n  第二行\n\n3. 保留缩进和换行";
		const result = workingMemory(
			[page(1, "旧请求"), page(2, request), page(3, "继续")],
			"修复中，下一步运行测试。",
			1024,
			4096,
			1024,
		);
		const memory = result.memory ?? "";
		expect(memory).toContain("## Working state");
		expect(memory).toContain("旧请求");
		expect(memory).toContain(request);
		expect(memory).toContain("继续");
		expect(memory.indexOf("旧请求")).toBeLessThan(memory.indexOf(request));
		expect(memory.indexOf(request)).toBeLessThan(memory.indexOf("继续"));
		expect(memory).toContain("修复中，下一步运行测试。");
	});

	it("truncates only the tail and points to the local page files and parts", () => {
		const request = `开头-${"长".repeat(500)}-结尾`;
		const result = workingMemory(
			[
				page(25, request.slice(0, 250), {
					path: "/pages/p025.md",
					part: 1,
					index: 1,
				}),
				page(26, request.slice(250), {
					path: "/pages/p026.md",
					part: 2,
					index: 1,
				}),
			],
			"模型摘要",
			120,
			1024,
			1024,
		);
		const memory = result.memory ?? "";
		const recent = memory.split("\n\n### Model notes\n模型摘要")[0] ?? "";
		const prefix = recent
			.slice(recent.indexOf("### User request"))
			.split("\n")[1]
			?.split("\n\n[truncated")[0];
		expect(estimateTokens(prefix ?? "")).toBeLessThanOrEqual(120);
		expect(memory).toContain("开头-");
		expect(memory).not.toContain("-结尾");
		expect(memory).toContain("truncated; full request:");
		expect(memory).toContain("/pages/p025.md (p025)");
		expect(memory).toContain("/pages/p026.md (p026 part=2)");
		expect(memory).toContain("模型摘要");
		const body = recent
			.slice(recent.indexOf("### User request"))
			.replace(/^[^\n]*\n/, "");
		expect(estimateTokens(body)).toBeLessThanOrEqual(120);
	});

	it("identifies requests by branch index even when they share a page", () => {
		const first = page(7, "第一条", { index: 41 });
		const result = workingMemory(
			[
				{
					...first,
					page: {
						...first.page,
						turns: [
							{
								entries: [
									{ index: 41, role: "user", content: "第一条" },
									{ index: 44, role: "user", content: "第二条" },
								],
							},
						],
					},
				},
			],
			"模型摘要",
			1024,
			4096,
			1024,
		);
		expect(result.memory).toContain("### User request t41\n第一条");
		expect(result.memory).toContain("### User request t44\n第二条");
	});

	it("gives every compressed user request its own budget and pointer", () => {
		const first = `第一条-${"甲".repeat(300)}-第一条尾`;
		const second = `第二条-${"乙".repeat(300)}-第二条尾`;
		const result = workingMemory(
			[page(1, first), page(2, second)],
			"",
			120,
			1024,
			1024,
		);
		const memory = result.memory ?? "";
		for (const [marker, tail, pagePath] of [
			["第一条-", "-第一条尾", "/pages/p001.md (p001)"],
			["第二条-", "-第二条尾", "/pages/p002.md (p002)"],
		] as const) {
			expect(memory).toContain(marker);
			expect(memory).not.toContain(tail);
			expect(memory).toContain(pagePath);
		}
		const sections = memory.split("### User request").slice(1);
		expect(sections).toHaveLength(2);
		for (const section of sections) {
			const prefix = section
				.replace(/^[^\n]*\n/, "")
				.split("\n\n[truncated")[0];
			expect(estimateTokens(prefix ?? "")).toBeLessThanOrEqual(120);
		}
	});

	it("leaves model memory free-form without field parsing or temporary ID filtering", () => {
		const result = workingMemory(
			[page(1, "请求")],
			"goal 可以是任意格式\n参考 o1 和 o2 的输出\n普通段落",
			1024,
			4096,
			1024,
		);
		expect(result.memory).toContain(
			"goal 可以是任意格式\n参考 o1 和 o2 的输出\n普通段落",
		);
	});

	it("enforces the model memory token budget without touching the recent request", () => {
		const result = workingMemory(
			[page(1, "请求")],
			"摘要".repeat(100),
			1024,
			4096,
			20,
		);
		const memory = result.memory ?? "";
		expect(memory).toContain("请求");
		expect(memory).toContain("摘要");
		expect(memory.match(/摘要/g)?.length ?? 0).toBeLessThan(100);
		expect(memory).toContain("[working memory truncated]");
		const modelOnly = workingMemory([], "摘要".repeat(100), 1024, 4096, 20);
		expect(
			estimateTokens(modelOnly.memory?.split("\n").slice(1).join("\n") ?? ""),
		).toBeLessThanOrEqual(20);
	});

	it("allows either section to be disabled independently", () => {
		const modelOnly = workingMemory(
			[page(1, "请求")],
			"模型摘要",
			0,
			4096,
			1024,
		);
		expect(modelOnly.memory).toContain("## Working state");
		expect(modelOnly.memory).toContain("模型摘要");
		expect(modelOnly.memory).not.toContain("请求");
		const recentOnly = workingMemory(
			[page(1, "请求")],
			"模型摘要",
			1024,
			4096,
			0,
		);
		expect(recentOnly.memory).toContain("请求");
		expect(recentOnly.memory).not.toContain("模型摘要");
		expect(workingMemory([page(1, "请求")], "模型摘要", 0, 0, 0)).toEqual({});
	});

	it("caps the total of all recent user request sections", () => {
		const first = "旧".repeat(80);
		const second = "新".repeat(80);
		const result = workingMemory(
			[page(1, first), page(2, second)],
			"",
			1024,
			150,
			0,
		);
		const recent = (result.memory ?? "").replace(/^[^\n]*\n/, "");
		expect(estimateTokens(recent)).toBeLessThanOrEqual(150);
		expect(recent).toContain("新");
		expect(recent).toContain("旧");
		expect(recent).toContain("/pages/p001.md");
	});
});
