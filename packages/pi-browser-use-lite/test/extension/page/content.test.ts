import { afterEach, describe, expect, it, vi } from "vitest";
import {
	extensionUrl,
	stubChrome,
	uninstallChrome,
} from "../input/chrome-stub.ts";
import { el, type FakeElement, loadSnapshotPage } from "./fake-page.ts";

const PAGE_GLOBAL = globalThis as { __piChromeSnapshotPage?: unknown };

async function snapshot(body: FakeElement, params: Record<string, unknown>) {
	PAGE_GLOBAL.__piChromeSnapshotPage = loadSnapshotPage({ body }).page;
	stubChrome({
		executeScript: (spec: Record<string, unknown>) =>
			spec.files
				? []
				: [
						{
							result: (spec.func as (...args: unknown[]) => unknown)(
								...(spec.args as unknown[]),
							),
						},
					],
	});
	const { snapshotPage } = await import(extensionUrl("page/snapshot.js"));
	return await snapshotPage({
		tabId: 7,
		maxElements: 80,
		textChars: 4000,
		...params,
	});
}

afterEach(() => {
	uninstallChrome();
	vi.resetModules();
	delete PAGE_GLOBAL.__piChromeSnapshotPage;
});

/** 列表页：标题带链接，数据在标题之外的行里。 */
function card(title: string, stats: string): FakeElement {
	const link = el("a", { attrs: { href: "/t" } }, [title]);
	const heading = el("h3", {}, [link]);
	heading.querySelector = (selector: string) =>
		selector === "a[href]" ? link : null;
	return el("article", {}, [heading, el("p", {}, [stats])]);
}
const menu = el("nav", {}, [el("a", { attrs: { href: "/" } }, ["首页"])]);
const long = "正文内容".repeat(60);

describe("text outline", () => {
	it("标题带级别和链接引用，正文分行，不含站点导航", async () => {
		const { text } = await snapshot(
			el("body", {}, [
				menu,
				card("甲", "12 条评论"),
				el("p", {}, [long]),
				el("footer", {}, ["营业执照"]),
			]),
			{ mode: "text", outline: true },
		);
		expect(text).toMatch(/^### 甲 \u2063@\w+e\d+\n12 条评论\n正文/);
		expect(text).not.toMatch(/首页|营业执照/);
	});

	it("去掉导航后几乎没有正文，说明判断失准，退回整页", async () => {
		const { text } = await snapshot(el("body", {}, [menu, "短"]), {
			mode: "text",
			outline: true,
		});
		expect(text).toContain("首页");
	});

	it("过滤命中附上所在标题，短标签附上下一行的值", async () => {
		const { text } = await snapshot(
			el("body", {}, [
				card("甲", "12 条评论"),
				card("乙", "412 条评论"),
				card("丙", "没有"),
				el("div", {}, ["优惠码"]),
				el("div", {}, ["VIP-9"]),
				el("div", {}, ["无关"]),
			]),
			{ mode: "text", outline: true, query: ["评论", "优惠码"] },
		);
		const lines = text.replace(/ \u2063@\w+/g, "").split("\n");
		expect(lines).toEqual([
			"### 甲",
			"12 条评论",
			"### 乙",
			"412 条评论",
			"### 丙",
			"优惠码",
			"VIP-9",
		]);
	});

	it("超长段落只留命中附近", async () => {
		const { text } = await snapshot(
			el("body", {}, [el("p", {}, [`${long}${long}缓存 42 分钟${long}`])]),
			{ mode: "text", outline: true, query: "缓存" },
		);
		expect(text).toContain("缓存 42 分钟");
		expect(text.length).toBeLessThanOrEqual(402);
	});

	it("不传 outline 时保持原样，兼容入口不受影响", async () => {
		const { text } = await snapshot(
			el("body", {}, [menu, card("甲", "12 条评论")]),
			{ mode: "text" },
		);
		expect(text).toBe("### 甲\n首页 甲 12 条评论");
	});
});

describe("动作后的变更", () => {
	type Changes = { added: number; lines?: string[]; text?: string };
	async function diff(before: FakeElement[], after: FakeElement[]) {
		const body = el("body", {}, before);
		await snapshot(body, {});
		const { markBaseline, changesSince, collectPage } = await import(
			extensionUrl("page/snapshot.js")
		);
		const baseline = await markBaseline(7, { diffText: true });
		body.childNodes.length = 0;
		for (const child of after) {
			child.parentElement = body;
			body.childNodes.push(child);
		}
		const payload = await collectPage(7, { diffText: true });
		return (await changesSince(7, baseline, payload)) as Changes;
	}
	const button = (name: string) => el("button", {}, [name]);

	it("表格重绘互相抵消，后出现的提示排在最前", async () => {
		const names = ["编辑", "打印", "详情"];
		const { lines, text } = await diff(names.map(button), [
			...names.map(button),
			button("撤销"),
			el("div", { attrs: { role: "alert" } }, ["保存成功，工单号 WO-1"]),
		]);
		expect(lines?.[0]).toMatch(/^\+ \w+ alert "保存成功，工单号 WO-1"$/);
		expect(lines?.[1]).toMatch(/^\+ \w+ button "撤销"$/);
		expect(lines?.[2]).toMatch(/^3 redrawn/);
		expect(lines).toHaveLength(3);
		expect(text).toContain("工单号 WO-1");
	});

	it("加载更多只给新增正文，同名按钮不刷屏", async () => {
		const reply = (user: string, text: string) =>
			el("div", {}, [el("p", {}, [`${user}：${text}`]), button("赞")]);
		const old = reply("甲", "旧回复");
		const { added, lines, text } = await diff(
			[old],
			[old, ...["乙", "丙", "丁", "戊", "己"].map((u) => reply(u, "新回复"))],
		);
		expect(added).toBe(5);
		expect(lines).toHaveLength(3);
		expect(text).toContain("己：新回复");
		expect(text).not.toContain("旧回复");
	});
});

describe("控件清单", () => {
	it("不占位置的空链接不列出", async () => {
		const { elements } = await snapshot(
			el("body", {}, [
				el("a", {
					attrs: { href: "/t", "aria-label": "标题" },
					rect: { x: 0, y: 0, width: 0, height: 0 },
				}),
				el("a", { attrs: { href: "/t" } }, ["标题"]),
			]),
			{},
		);
		expect(elements).toHaveLength(1);
	});

	it("结构容器不当控件，能聚焦的短行保留", async () => {
		const { elements } = await snapshot(
			el("body", {}, [
				el("div", { attrs: { role: "main", tabindex: "0" } }, [
					long,
					el("div", { attrs: { role: "row", tabindex: "0" } }, ["张三 周报"]),
					el("ul", { attrs: { role: "list" } }, [el("button", {}, ["赞"])]),
				]),
			]),
			{},
		);
		expect(elements.map((e: { role: string }) => e.role)).toEqual([
			"row",
			"button",
		]);
	});

	it("对话框不重复自己的正文", async () => {
		const { elements } = await snapshot(
			el("body", {}, [
				el("div", { attrs: { role: "dialog", "aria-label": "登录" } }, [
					"说明文字",
				]),
			]),
			{},
		);
		expect(elements[0]).toMatchObject({ role: "dialog", name: "登录" });
		expect(JSON.stringify(elements)).not.toContain("说明文字");
	});

	it("导航链接标记 nav 并排到最后，截断时先丢它们", async () => {
		const { elements } = await snapshot(
			el("body", {}, [
				el("header", {}, [
					el("a", { attrs: { href: "/" } }, ["首页"]),
					el("input", { attrs: { "aria-label": "搜索" } }),
				]),
				el("article", {}, [
					el("header", {}, [el("a", { attrs: { href: "/a" } }, ["作者"])]),
				]),
			]),
			{ rows: true, overview: 300, maxElements: 2 },
		);
		expect(elements.map((e: { name: string }) => e.name)).toEqual([
			"搜索",
			"作者",
		]);
		// 文章自己的 header 不是站点页眉。
		expect(elements[1].nav).toBeUndefined();
	});
});
