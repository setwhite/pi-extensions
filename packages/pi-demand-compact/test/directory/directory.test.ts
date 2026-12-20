import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../src/config/index.ts";
import {
	buildTailInstruction,
	directoryBudget,
	groupsForPages,
	inheritSummary,
	type PageListEntry,
	type PageRef,
	renderDirectory,
	renderPageList,
	renderToolList,
	toolHintsFor,
	withTailInstruction,
} from "../../src/directory/index.ts";

const PROMPTS = {
	pagesHeader: "## Pages",
	pointer: "When checking {topic}, read `{path}`",
};

function page(
	number: number,
	overrides: Partial<PageListEntry> = {},
): PageListEntry {
	return {
		number,
		from: number * 10,
		to: number * 10 + 5,
		task: `task ${number}`,
		anchors: [],
		tools: [],
		...overrides,
	};
}

function ref(
	number: number,
	path = `/cold/p00${number}-t1-2-abcd1234.md`,
): PageRef {
	return {
		number,
		from: number * 10,
		to: number * 10 + 5,
		task: `task ${number}`,
		path,
	};
}

describe("renderPageList", () => {
	it("renders the page number, turn range, user anchors and tools", () => {
		const lines = renderPageList(
			[
				page(7, { anchors: [], task: "实现落地", tools: ["bash", "read"] }),
				page(9, { anchors: ["配置校验怎么测"], tools: ["bash"] }),
			],
			40,
		);

		expect(lines).toEqual([
			"p007  t70-75  cont. p006 [实现落地]  tools: bash, read",
			"p009  t90-95  u: 配置校验怎么测  tools: bash",
		]);
	});

	it("truncates every anchor to maxAnchorChars code points", () => {
		const lines = renderPageList([page(1, { anchors: ["配".repeat(50)] })], 40);

		expect(lines[0]).toContain(`u: ${"配".repeat(40)}`);
		expect(Array.from(lines[0] ?? "")).not.toContain("配".repeat(41));
	});

	it("keeps three anchors and folds the rest into +N", () => {
		const lines = renderPageList(
			[page(1, { anchors: ["a", "b", "c", "d", "e"] })],
			40,
		);

		expect(lines[0]).toContain("u: a; b; c +2");
	});

	it("uses the page number before it when the list starts mid-session", () => {
		const lines = renderPageList([page(7), page(10)], 40);
		expect(lines[1]).toContain("cont. p009");

		expect(lines[0]).toContain("cont. p006 [task 7]");
	});

	it("lists each tool name once, in first-seen order", () => {
		const lines = renderPageList(
			[page(1, { anchors: ["x"], tools: ["bash", "read", "bash"] })],
			40,
		);

		expect(lines[0]).toContain("tools: bash, read");
	});
});

describe("tail instruction", () => {
	it("renders tool list and parses oN tool hints with previous constraints carried forward", () => {
		const toolLines = renderToolList(
			[
				{
					id: "o1",
					toolName: "bash",
					direction: "output",
					target: "pnpm test",
					lines: 120,
					bounds: ["RUN", "FAIL"],
				},
			],
			40,
		);
		expect(toolLines[0]).toContain("o1  bash(output, 120L)  pnpm test");
		const tail = buildTailInstruction(["p001  t1-2  u: a"], 512, 60, {
			prompt: DEFAULTS.prompt,
			toolLines,
			previousConstraints: ["Never push to remote"],
		});
		expect(tail).toContain("Tools:\no1");
		expect(tail).toContain(DEFAULTS.prompt.prewarm);
		expect(tail).toContain(DEFAULTS.prompt.memory);
		expect(tail).toContain("resume without rereading history");
		expect(tail).toContain("decisions: chosen approach and why");
		expect(tail).toContain("progress: actual changes");
		expect(tail).toContain("next: first concrete action");
		expect(tail).toContain("paths and symbols");
		expect(tail).toContain("Page example: p001 ");
		expect(tail).toContain("Tool example: o1 ");
		expect(tail).toContain("Never refer to temporary tool IDs");
		expect(tail).toContain("Never push to remote");
		const parsed = toolHintsFor(
			["o1", "o2"],
			"o1 测试失败堆栈：auth.test.ts 报 401\no9 无关",
			60,
		);
		expect(parsed.get("o1")).toBe("测试失败堆栈：auth.test.ts 报 401");
		expect(parsed.get("o2")).toBeUndefined();
	});

	it("puts the page list between the header and the output contract", () => {
		const tail = buildTailInstruction(["p001  t1-2  u: a"], 512, 48, {
			prompt: { prewarm: "Prioritize failures.", memory: "Keep blockers." },
		});
		expect(tail).toContain("Do not continue the task or call tools.");
		expect(tail).toContain("Prioritize failures.");
		expect(tail).toContain("Keep blockers.");
		expect(tail).not.toContain(DEFAULTS.prompt.prewarm);
		expect(tail).not.toContain(DEFAULTS.prompt.memory);
		expect(tail).not.toContain("Tools:");
		expect(tail).not.toContain("Tool example:");
		expect(tail).toContain("Pages:\np001  t1-2  u: a\n");
		expect(tail).toContain("48 characters");
		expect(tail).toContain("when to reopen");
		expect(tail).toContain("at most 512 tokens");
		expect(tail).toContain("constraints:");
	});

	it("omits memory and past constraints when memory is off", () => {
		const tail = buildTailInstruction(["p001  t1-2"], 0, 60, {
			prompt: DEFAULTS.prompt,
			toolLines: ["o1  bash(output, 120L)"],
			previousConstraints: ["Never push"],
		});
		expect(tail).toContain("Tools:\no1");
		expect(tail).toContain("Pages:\np001");
		expect(tail).toContain(DEFAULTS.prompt.prewarm);
		expect(tail).not.toContain(DEFAULTS.prompt.memory);
		expect(tail).not.toContain("constraints:");
		expect(tail).not.toContain("Never push");
	});

	it("appends exactly one user message and copies the prefix byte for byte", () => {
		const messages = [
			{ role: "system", content: "sys" },
			{ role: "user", content: "hi" },
		];

		const next = withTailInstruction(messages, "Pages:\np001", 123);

		expect(next.slice(0, messages.length)).toEqual(messages);
		expect(next).toHaveLength(3);
		expect(next[2]).toEqual({
			role: "user",
			content: "Pages:\np001",
			timestamp: 123,
		});
	});
});

describe("groupsForPages", () => {
	it("accepts wrapped IDs and common separators without matching prose or ranges", () => {
		const text = [
			"see p001 not a hint",
			"p001-002 range",
			"p001:   ",
			"p001.md not a hint",
			"- `p001`：核对超时",
			"* p2: trace",
			"`p003` standalone",
			"4. p004：无空格",
			"- o1 verify count",
			"`o2`: verify error",
			"o3：超时",
			"o4: out of list",
		].join("\n");
		expect(
			groupsForPages([ref(1), ref(2), ref(3), ref(4)], text, 60).map(
				(group) => group.topic,
			),
		).toEqual(["核对超时", "trace", "standalone", "无空格"]);
		expect([...toolHintsFor(["o1", "o2", "o3"], text, 60)]).toEqual([
			["o1", "verify count"],
			["o2", "verify error"],
			["o3", "超时"],
		]);
	});

	it("accepts semantic cues, but the model cannot rewrite a retained page or its path", () => {
		const groups = groupsForPages(
			[
				{ ...ref(1), task: "继续吧", anchors: ["继续吧"] },
				{ ...ref(2), hint: "核对换模型后是否重新向量化" },
			],
			"p001 排查删除旧版后新版镜像消失\np002 覆盖旧提示\np003 额外页",
			60,
		);
		expect(groups.map((group) => group.topic)).toEqual([
			"排查删除旧版后新版镜像消失",
			"核对换模型后是否重新向量化",
		]);
	});

	it("keeps one pointer per listed page in page order despite missing or duplicate hints", () => {
		const groups = groupsForPages(
			[ref(1), ref(2, "C:\\cold\\p002.md"), ref(3)],
			"p002 配置校验怎么测\np009 不在清单里\np001 页文件怎么写\np001 重复提示",
			60,
		);

		expect(groups).toEqual([
			{
				number: 1,
				topic: "页文件怎么写",
				path: "/cold/p001-t1-2-abcd1234.md",
			},
			{
				number: 2,
				topic: "配置校验怎么测",
				path: "C:/cold/p002.md",
			},
			{
				number: 3,
				topic: "t30–35",
				path: "/cold/p003-t1-2-abcd1234.md",
			},
		]);
	});

	it("keeps a complete clause from an overlong cue unless a fitting hint follows", () => {
		const groups = groupsForPages(
			[ref(1), ref(2)],
			"p001 核对评测基线，重跑被额度拦截\np002 核对评测基线，重跑被额度拦截\np002 额度耗尽",
			10,
		);
		expect(groups.map((group) => group.topic)).toEqual([
			"核对评测基线",
			"额度耗尽",
		]);
	});

	it("rejects standalone console wrapper tags as page and tool hints", () => {
		const text = [
			"p001 <console_output>",
			"p002 有效页提示",
			"p003 </console_output>",
			"p004 <console_output>",
			"p004 后续有效提示",
			"o1 <console_output>",
			"o2 有效工具提示",
			"o3 </console_output>",
		].join("\n");
		expect(
			groupsForPages([ref(1), ref(2), ref(3), ref(4)], text, 60).map(
				(group) => group.topic,
			),
		).toEqual(["t10–15", "有效页提示", "t30–35", "后续有效提示"]);
		expect([...toolHintsFor(["o1", "o2", "o3"], text, 60)]).toEqual([
			["o2", "有效工具提示"],
		]);
	});

	it("ignores ranges and unsplittable overlong hints without removing any page", () => {
		const groups = groupsForPages(
			[
				{
					...ref(1),
					anchors: ["原始任务描述"],
					task: "原始任务描述\n下一行",
				},
				{ ...ref(2), task: "继承的上一页任务" },
			],
			`p001-002 旧的格式\np002 ${"问".repeat(61)}`,
			60,
		);

		expect(groups.map((group) => group.topic)).toEqual([
			"原始任务描述",
			"t20–25",
		]);
	});
});

describe("renderDirectory", () => {
	it("omits inherited task headings even for old page links", () => {
		const groups = [
			{ number: 1, task: "Archive", topic: "page.ts", path: "/cold/p001.md" },
			{ number: 2, task: "Archive", topic: "file.ts", path: "/cold/p002.md" },
			{ number: 3, task: "QA", topic: "pnpm check", path: "/cold/p003.md" },
		];
		expect(renderDirectory(groups, DEFAULTS.prompt)).toContain(
			[
				"Base: `/cold/`",
				"- `p001.md` page.ts",
				"- `p002.md` file.ts",
				"- `p003.md` pnpm check",
			].join("\n"),
		);
	});

	it("shares only consecutive page directories, preserving order across branch changes", () => {
		const groups = groupsForPages(
			[
				ref(1, "C:\\My Pages\\a\\p001.md"),
				ref(2, "C:\\My Pages\\a\\p002.md"),
				ref(3, "C:/My Pages/b/p003.md"),
				ref(4, "/other/c/p004.md"),
				ref(5, "/other/c/p005.md"),
				ref(6, "C:/My Pages/a/p006.md"),
			],
			[1, 2, 3, 4, 5, 6].map((n) => `p00${n} task ${n}`).join("\n"),
			60,
		);
		expect(renderDirectory(groups, DEFAULTS.prompt)).toBe(
			[
				DEFAULTS.prompt.pagesHeader,
				"Base: `C:/My Pages/a/`",
				"- `p001.md` task 1",
				"- `p002.md` task 2",
				"- `C:/My Pages/b/p003.md` task 3",
				"Base: `/other/c/`",
				"- `p004.md` task 4",
				"- `p005.md` task 5",
				"- `C:/My Pages/a/p006.md` task 6",
			].join("\n"),
		);
	});

	it("lists a single page once with its absolute path and one read instruction", () => {
		const groups = groupsForPages([ref(1)], "p001 全仓文档死链检查", 60);
		expect(renderDirectory(groups, DEFAULTS.prompt)).toBe(
			[
				DEFAULTS.prompt.pagesHeader,
				"- `/cold/p001-t1-2-abcd1234.md` 全仓文档死链检查",
			].join("\n"),
		);
	});

	it("renders one topic line followed by its pointer lines", () => {
		const text = renderDirectory(
			[
				{
					from: 1,
					to: 2,
					topic: "实现落地",
					pointers: [
						{ when: "页文件怎么写", path: "/cold/p002.md" },
						{ when: "配置校验怎么测", path: "/cold/p011.md" },
					],
				},
			],
			PROMPTS,
		);

		expect(text).toBe(
			[
				"## Pages",
				"- 实现落地",
				"  When checking 页文件怎么写, read `/cold/p002.md`",
				"  When checking 配置校验怎么测, read `/cold/p011.md`",
			].join("\n"),
		);
	});

	it("keeps page numbers and token counts out of group lines", () => {
		const text = renderDirectory(
			[
				{
					from: 1,
					to: 2,
					topic: "实现落地",
					pointers: [{ when: "x", path: "/cold/p002.md" }],
				},
			],
			PROMPTS,
		);

		expect(text.split("\n")[1]).toBe("- 实现落地");
		expect(text.split("\n")[1]).not.toMatch(/p\d{3}|token/i);
	});

	it("returns an empty string when there is no group", () => {
		expect(renderDirectory([], PROMPTS)).toBe("");
	});
});

describe("inheritSummary", () => {
	it("appends flat page links to a v1 summary without rewriting the prefix", () => {
		const summary =
			"## Pages\n- 旧主题\n  When checking 旧, read `/old/p001.md`";
		const groups = groupsForPages(
			[ref(2, "/new/p002.md"), ref(3, "/new/p003.md")],
			"p002 指针\np003 清理",
			60,
		);
		expect(
			inheritSummary({ summary, ours: true }, groups, DEFAULTS.prompt),
		).toBe(
			[summary, "Base: `/new/`", "- `p002.md` 指针", "- `p003.md` 清理"].join(
				"\n",
			),
		);
	});

	it("appends new groups to an earlier summary from this extension", () => {
		const previous = {
			summary: "## Pages\n- 旧主题\n  When checking 旧, read `/cold/p001.md`",
			ours: true,
		};

		const summary = inheritSummary(
			previous,
			[
				{
					from: 3,
					to: 3,
					topic: "新主题",
					pointers: [{ when: "新", path: "/cold/p003.md" }],
				},
			],
			PROMPTS,
		);

		expect(summary.startsWith(previous.summary)).toBe(true);
		expect(summary.match(/^## Pages$/gm)).toHaveLength(1);
		expect(summary).toContain("- 旧主题");
		expect(summary).toContain("- 新主题");
	});

	it("keeps an earlier summary from another writer as a paragraph, then starts a directory", () => {
		const summary = inheritSummary(
			{ summary: "Native summary.\n\nSecond paragraph.", ours: false },
			[
				{
					from: 3,
					to: 3,
					topic: "新主题",
					pointers: [{ when: "新", path: "/cold/p003.md" }],
				},
			],
			PROMPTS,
		);

		expect(summary.startsWith("Native summary.\n\nSecond paragraph.")).toBe(
			true,
		);
		expect(summary).toContain("\n\n## Pages\n- 新主题");
	});

	it("returns just the directory for the first compaction", () => {
		expect(
			inheritSummary(
				undefined,
				[
					{
						from: 1,
						to: 1,
						topic: "首个",
						pointers: [{ when: "x", path: "/cold/p001.md" }],
					},
				],
				PROMPTS,
			),
		).toBe("## Pages\n- 首个\n  When checking x, read `/cold/p001.md`");
	});
});

describe("directoryBudget", () => {
	it("is over budget only above the limit", () => {
		const measure = (text: string) => text.length;

		expect(directoryBudget("12345", measure, 5).overBudget).toBe(false);
		expect(directoryBudget("123456", measure, 5).overBudget).toBe(true);
		expect(directoryBudget("123456", measure, 5).tokens).toBe(6);
	});
});
