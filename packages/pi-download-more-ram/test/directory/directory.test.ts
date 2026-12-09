import { describe, expect, it } from "vitest";
import {
	buildTailInstruction,
	directoryBudget,
	inheritSummary,
	type PageListEntry,
	type PageRef,
	parseDirectory,
	renderDirectory,
	renderPageList,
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
		const lines = renderPageList([page(7)], 40);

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
	it("puts the page list between the header and the output contract", () => {
		expect(buildTailInstruction(["p001  t1-2  u: a"])).toBe(
			[
				"Pages:",
				"p001  t1-2  u: a",
				"",
				"Output groups only:",
				"<pages> <topic>",
				"> <when> -> <page>",
				"Pages = single page or range.",
			].join("\n"),
		);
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

describe("parseDirectory", () => {
	const pages = [ref(1), ref(2), ref(3), ref(4)];

	it("parses groups and resolves each pointer to an absolute page path", () => {
		const parsed = parseDirectory(
			[
				"p001-003 实现落地",
				"> 页文件怎么写 -> p002",
				"> 配置校验怎么测 -> p003",
				"p004 收尾",
				"> 测试 -> p004",
			].join("\n"),
			pages,
			60,
		);

		expect(parsed.dropped).toBe(0);
		expect(parsed.groups).toEqual([
			{
				from: 1,
				to: 3,
				topic: "实现落地",
				pointers: [
					{ when: "页文件怎么写", path: "/cold/p002-t1-2-abcd1234.md" },
					{ when: "配置校验怎么测", path: "/cold/p003-t1-2-abcd1234.md" },
				],
			},
			{
				from: 4,
				to: 4,
				topic: "收尾",
				pointers: [{ when: "测试", path: "/cold/p004-t1-2-abcd1234.md" }],
			},
		]);
	});

	it("normalizes backslashes in page paths", () => {
		const parsed = parseDirectory(
			"p001 构建\n> 日志 -> p001",
			[ref(1, "C:\\cold\\p001-t1-2-abcd1234.md")],
			60,
		);

		expect(parsed.groups[0]?.pointers[0]?.path).toBe(
			"C:/cold/p001-t1-2-abcd1234.md",
		);
	});

	it("drops a group whose page is outside the page list", () => {
		const parsed = parseDirectory(
			"p001 保留\n> x -> p001\np009 越界\n> x -> p009",
			pages,
			60,
		);

		expect(parsed.groups.map((group) => group.topic)).toEqual(["保留"]);
		expect(parsed.dropped).toBe(1);
	});

	it("drops a group without any pointer line", () => {
		const parsed = parseDirectory(
			"p001 保留\n> x -> p001\np002 只有主题",
			pages,
			60,
		);

		expect(parsed.groups.map((group) => group.topic)).toEqual(["保留"]);
		expect(parsed.dropped).toBe(1);
	});

	it("drops a group whose topic is longer than maxPointerChars", () => {
		const parsed = parseDirectory(
			`p001 保留\n> x -> p001\np002 ${"主".repeat(61)}\n> x -> p002`,
			pages,
			60,
		);

		expect(parsed.groups.map((group) => group.topic)).toEqual(["保留"]);
		expect(parsed.dropped).toBe(1);
	});

	it("drops a group whose pointer is longer than maxPointerChars", () => {
		const parsed = parseDirectory(
			`p001 保留\n> x -> p001\np002 构建\n> ${"问".repeat(61)} -> p002`,
			pages,
			60,
		);

		expect(parsed.groups.map((group) => group.topic)).toEqual(["保留"]);
		expect(parsed.dropped).toBe(1);
	});

	it("backfills one fallback group when nothing parses", () => {
		const parsed = parseDirectory(
			"the model wrote prose instead",
			[ref(1, "/cold/p001-t1-2-abcd1234.md")],
			60,
		);

		expect(parsed.groups).toHaveLength(1);
		expect(parsed.groups[0]).toMatchObject({
			from: 1,
			to: 1,
			topic: "task 1",
		});
		expect(parsed.groups[0]?.pointers[0]).toEqual({
			when: "task 1",
			path: "/cold/p001-t1-2-abcd1234.md",
		});
	});

	it("keeps page numbers out of the fallback topic when the task is empty", () => {
		const parsed = parseDirectory(
			"the model wrote prose instead",
			[{ ...ref(3), task: "" }],
			60,
		);

		expect(parsed.groups[0]?.topic).not.toMatch(/p\d{3}/);
	});

	it("does not invent a group when there are no pages", () => {
		expect(parseDirectory("anything", [], 60)).toEqual({
			groups: [],
			dropped: 0,
		});
	});

	it("counts every dropped group", () => {
		const parsed = parseDirectory(
			[
				"p001 保留",
				"> x -> p001",
				"p009 越界",
				"> x -> p009",
				"p002 无指针",
			].join("\n"),
			pages,
			60,
		);

		expect(parsed.groups.map((group) => group.topic)).toEqual(["保留"]);
		expect(parsed.dropped).toBe(2);
	});
});

describe("renderDirectory", () => {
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
