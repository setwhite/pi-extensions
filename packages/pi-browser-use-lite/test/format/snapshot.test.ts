import { expect, it } from "vitest";
import { shortTitle, shortUrl, snapshotText } from "../../src/format/index.ts";

it("refs 输出紧凑元素行：状态、frame、短标题 URL，省略空字段", () => {
	const longUrl = `https://example.test/${"a".repeat(300)}`;
	const longTitle = `${"T".repeat(120)}\nsecond line`;
	const text = snapshotText({
		mode: "refs",
		url: longUrl,
		title: longTitle,
		summary: "",
		hints: [],
		elements: [
			{
				ref: "tok0e1",
				tag: "input",
				role: "checkbox",
				name: "Accept",
				text: "",
				type: "checkbox",
				checked: true,
				disabled: false,
			},
			{
				ref: "tok0e2",
				tag: "button",
				name: "Buy",
				text: "Buy",
				disabled: true,
				frame: "f1",
			},
		],
	});

	expect(text.split("\n")).toEqual([
		`url: ${shortUrl(longUrl)}`,
		`title: ${shortTitle(longTitle)}`,
		"elements:",
		'  tok0e1 checkbox "Accept" checked',
		'  tok0e2 button "Buy" disabled frame="f1"',
	]);
	expect(text).not.toContain("summary");
	expect(text).not.toContain("headings");
	expect(text).not.toContain("changes");
});

it("query 无命中只留短提示", () => {
	const text = snapshotText(
		{
			mode: "refs",
			url: "https://a",
			title: "A",
			elements: [],
			hints: ['no element matched query "zzz"'],
		},
		true,
	);

	expect(text).toBe('hint: no element matched query "zzz"');
});

it("full 保留标题、正文与结构，空字段不渲染", () => {
	const withData = snapshotText({
		mode: "full",
		url: "https://a",
		title: "A",
		summary: "sum",
		headings: [{ level: 2, text: "H" }],
		elements: [
			{
				ref: "e1",
				tag: "button",
				name: "Go",
				checked: true,
				selected: true,
				expanded: true,
				filled: true,
			},
		],
		text: "body",
		truncated: true,
	});
	expect(withData).toContain("summary: sum");
	expect(withData).toContain("headings:\n  h2 H");
	expect(withData).toContain(
		'elements:\n  e1 button "Go" checked selected expanded filled',
	);
	expect(withData).toContain("body");
	expect(withData).toContain("[truncated]");

	const empty = snapshotText({
		mode: "full",
		url: "https://a",
		title: "A",
		headings: [],
		elements: [],
		hints: [],
		text: "",
	});
	expect(empty).toBe("url: https://a\ntitle: A");
});

it("changes 只渲染变更块，不重复 url 与 title", () => {
	const text = snapshotText({
		mode: "changes",
		url: "https://a",
		title: "A",
		changes: {
			added: 1,
			removed: 2,
			updated: 3,
			lines: ['+ button "Go"'],
			note: "no previous snapshot",
		},
	});

	expect(text).toBe(
		'changed: +1 -2 ~3\n  + button "Go"\nnote: no previous snapshot',
	);
});

it("短标题与短 URL 压空白并截到上限", () => {
	expect(shortTitle("A\n B")).toBe("A B");
	expect(shortTitle("x".repeat(120))).toHaveLength(96);
	expect(shortTitle("x".repeat(120)).endsWith("…")).toBe(true);
	expect(shortUrl(`https://a/${"y".repeat(300)}`)).toHaveLength(180);
});

it("典型 refs 输出在 4k 字符内", () => {
	const elements = Array.from({ length: 80 }, (_, index) => ({
		ref: `tok0e${index + 1}`,
		tag: "button",
		role: "button",
		name: `Action ${index}`,
		text: `Action ${index}`,
	}));
	const text = snapshotText({
		mode: "refs",
		url: "https://example.test/page",
		title: "Example",
		summary: "s".repeat(500),
		elements,
	});

	expect(text.length).toBeLessThan(4_000);
});
