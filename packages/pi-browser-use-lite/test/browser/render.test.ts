import { describe, expect, it } from "vitest";
import { buildConfig } from "../../src/config/validate.ts";
import type { Snapshot, SnapshotElement } from "../../src/format/index.ts";
import {
	exactLabel,
	render,
	resolve,
	shortLink,
} from "../../src/tools/browser/page.ts";
import { createRefs } from "../../src/tools/browser/refs.ts";

const { output } = buildConfig({}, ".", []);
const page = "https://site.test/list";
const link = (ref: string, name: string, href: string, nav = false) =>
	({ ref, role: "link", name, href, nav }) satisfies SnapshotElement;
const view = (elements: SnapshotElement[], text?: string): Snapshot => ({
	mode: "refs",
	url: page,
	elements,
	text,
});
const filtered = { step: { op: "read", value: "x" } } as const;

describe("渲染去噪", () => {
	it("一张卡片的图片链接、标题和标题链接只占一行", () => {
		const out = render(
			view([
				link("1", "", `${page}/7`),
				{ ref: "2", role: "heading", name: "Pi 入门" },
				link("3", "Pi 入门", `${page}/7`),
				link("4", "Pi 入门", `${page}/7`),
			]),
			output,
		);
		expect(out).toBe("@3 link Pi 入门");
	});

	it("同名但地址不同的链接都保留", () => {
		const out = render(
			view([link("1", "详情", `${page}/1`), link("2", "详情", `${page}/2`)]),
			output,
		);
		expect(out).toMatch(/@1 .*\n@2 /);
	});

	it("导航链接合成一行名称，导航里的输入框仍有引用", () => {
		const out = render(
			view([
				link("1", "首页", "https://site.test/", true),
				link("2", "热榜", "https://site.test/hot", true),
				{ ref: "3", role: "textbox", name: "搜索", nav: true },
				{ ref: "4", role: "button", nav: true },
				{ ref: "5", role: "button", name: "发布" },
			]),
			output,
		);
		expect(out).toBe(
			"@3 textbox 搜索\n@5 button 发布\nnav links (click by name): 首页 · 热榜",
		);
	});

	it("结果提示排在其他控件前面", () => {
		const out = render(
			view([
				{ ref: "1", role: "button", name: "编辑" },
				{ ref: "2", role: "alert", name: "工单号 WO-1" },
			]),
			output,
		);
		expect(out).toBe("@2 alert 工单号 WO-1\n@1 button 编辑");
	});

	it("无名输入框和正文里的无名按钮不能丢", () => {
		const out = render(
			view([
				{ ref: "1", role: "textbox" },
				{ ref: "2", role: "button" },
			]),
			output,
		);
		expect(out).toBe("@1 textbox\n@2 button");
	});

	it("多条筛选结果中，控件和正文同名时不拆掉编号与证据的关联", () => {
		const body = "### Order A @1\nRejected 412\n\n### Order B @2\nQueued 735";
		const out = render(
			view(
				[link("1", "Order A", `${page}/1`), link("2", "Order B", `${page}/2`)],
				body,
			),
			output,
			filtered,
		);
		expect(out).toContain(body);
	});

	it("控件行只显示前 120 字时，正文里的金额不能被去重", () => {
		const row = "a".repeat(120);
		const out = render(
			view(
				[{ ref: "r", role: "button", name: "Review", row }],
				`${row} total $95`,
			),
			output,
			filtered,
		);
		expect(out).toContain("total $95");
	});

	it("被预算截掉的控件不能再用来删除正文证据", () => {
		const controls = Array.from({ length: 20 }, (_, n) =>
			link(String(n), `Item ${n}`, `${page}/${n}`),
		);
		const out = render(
			view(controls, "Item 19"),
			{ ...output, refsChars: 500 },
			filtered,
		);
		expect(out).toContain("more; narrow read");
		expect(out).toContain("Item 19");
	});

	it("过滤结果按行分组，行文字只写一次，并给出短链接", () => {
		const row = "SO-9 王佳宁 待发货 编辑 打印";
		const out = render(
			view(
				[
					{ ...link("1", "详情", `${page}/9?spm=1.2&id=3`), row },
					{ ref: "2", role: "button", name: "编辑", row },
				],
				`${row}\n另有一行 x`,
			),
			output,
			filtered,
		);
		expect(out).toBe(
			`[${row}]\n@1 link 详情 ${page}/9?id=3\n@2 button 编辑\n另有一行 x`,
		);
	});
});

it("正文里已带引用的标题不再列成控件，数据跟着标题走", () => {
	const out = render(
		view(
			[
				link("1", "第 7 期", `${page}/7`),
				{ ref: "2", role: "heading", name: "第 7 期" },
				link("3", "码农G", "https://site.test/u/g"),
			],
			"### 第 7 期 @1\n码农G 8.0万",
		),
		output,
		{ overview: true },
	);
	expect(out).toBe("@3 link 码农G\n[text]\n### 第 7 期 @1\n码农G 8.0万");
});

it("链接只去掉跟踪参数，仍是可直接引用的完整地址", () => {
	expect(shortLink("https://site.test/v?id=1&utm_source=a#t")).toBe(
		"https://site.test/v?id=1#t",
	);
	expect(shortLink("https://site.test/v?vd_source=1")).toBe(
		"https://site.test/v",
	);
	expect(shortLink("javascript:void(0)")).toBe("javascript:void(0)");
});

describe("按名称定位", () => {
	const find = (label: string, elements: SnapshotElement[]) =>
		resolve(label, async () => view(elements));

	it("标题和它的链接同名时点链接", async () => {
		const elements = [
			{ ref: "1", role: "heading", name: "第 7 期" },
			link("2", "第 7 期", `${page}/7`),
			link("3", "第 7 期", `${page}/7`),
		];
		await expect(find("第 7 期", elements)).resolves.toEqual({ ref: "2" });
	});

	it("名称后只多了计数也算命中，多了别的字不算", async () => {
		const tab = { ref: "1", role: "link", name: "专栏 28" };
		await expect(find("专栏", [tab])).resolves.toEqual({ ref: "1" });
		await expect(find("专栏", [{ ...tab, name: "专栏管理" }])).rejects.toThrow(
			/not found/,
		);
		await expect(find("Pay", [{ ...tab, name: "Pay later" }])).rejects.toThrow(
			/not found/,
		);
		expect(exactLabel(tab, "专栏")).toBe(false);
	});

	it("长名称可以只给开头，短词不行", async () => {
		const mail = {
			ref: "1",
			role: "option",
			name: "云杉商城 会员日福利：优惠码已到账 12/23",
		};
		await expect(
			find("云杉商城 会员日福利：优惠码已到账", [mail]),
		).resolves.toEqual({ ref: "1" });
		await expect(find("云杉商城", [mail])).rejects.toThrow(/not found/);
		await expect(
			find("云杉商城 会员日福利：优惠码已到账", [
				mail,
				{ ...mail, ref: "2", name: `${mail.name} 副本` },
			]),
		).rejects.toThrow(/ambiguous/);
	});

	it("两个不同的同名按钮仍算歧义", async () => {
		await expect(
			find("赞", [
				{ ref: "1", role: "button", name: "赞 3" },
				{ ref: "2", role: "button", name: "赞 9" },
			]),
		).rejects.toThrow(/ambiguous/);
	});
});

describe("引用短号", () => {
	it("同一引用始终同号，进出桥能还原", () => {
		const refs = createRefs();
		const seen = refs.shorten({
			mode: "text",
			elements: [{ ref: "ab120e7" }, { ref: "ab120e8" }],
			text: "## 标题 \u2063@ab120e8\n联系 @ab120e8",
			changes: { lines: ["+ ab120e9 button 保存"] },
		});
		expect(seen.elements).toEqual([{ ref: "1" }, { ref: "2" }]);
		// 页面自己写的 @ 文字原样保留。
		expect(seen.text).toBe("## 标题 @2\n联系 @ab120e8");
		expect(seen.changes.lines).toEqual(["+ 3 button 保存"]);
		expect(refs.shorten({ element: { ref: "ab120e7" } })).toEqual({
			element: { ref: "1" },
		});
		expect(refs.expand({ ref: "2", from: { ref: "3" }, to: { x: 1 } })).toEqual(
			{ ref: "ab120e8", from: { ref: "ab120e9" }, to: { x: 1 } },
		);
	});

	it("没见过的短号原样送出，由浏览器端报 stale", () => {
		expect(createRefs().expand({ ref: "99" })).toEqual({ ref: "99" });
	});
});
