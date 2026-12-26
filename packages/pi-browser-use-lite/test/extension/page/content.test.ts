import { afterEach, describe, expect, it, vi } from "vitest";
import {
	extensionUrl,
	stubChrome,
	uninstallChrome,
} from "../input/chrome-stub.ts";
import {
	el,
	type FakeElement,
	fakeDocument,
	loadSnapshotPage,
} from "./fake-page.ts";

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
		expect(text).toMatch(/^### 甲 \u2063@\w+e\d+\n12 条评论\n\n正文/);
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
		const lines = text.replace(/ \u2063@\w+/g, "").split(/\n+/);
		expect(lines).toEqual([
			"### 甲",
			"12 条评论",
			"### 乙",
			"412 条评论",
			"优惠码",
			"VIP-9",
		]);
	});

	it("跨段定位取同一条记录，正查和反查都不带邻居", async () => {
		const record = (id: string, code: string) =>
			el("section", {}, [
				el("p", {}, [`Ticket ${id}: see assigned details beneath the notice.`]),
				el("p", {}, ["Check the platform before departure."]),
				el("p", {}, [`Confirmation code: ${code}`]),
			]);
		const body = el("body", {}, [
			record("T11", "R41"),
			record("T12", "R42"),
			record("T13", "R43"),
		]);
		for (const mode of ["refs", "text"])
			for (const query of ["T12", "R42"]) {
				const { text } = await snapshot(body, { mode, outline: true, query });
				expect(text).toContain("T12");
				expect(text).toContain("R42");
				expect(text).not.toMatch(/T11|R41|T13|R43/);
			}
	});

	it("短命中不借下一条记录、下一节或子文档的值", async () => {
		const value = () => el("p", {}, ["Other 981"]);
		const id = () => el("p", {}, ["T12"]);
		for (const [tag, attrs] of [
			["li", {}],
			["tr", {}],
			["article", {}],
			["div", { role: "row" }],
			["div", { role: "listitem" }],
		] as const) {
			const body = el("body", {}, [
				el(tag, { attrs }, [id()]),
				el(tag, { attrs }, [value()]),
			]);
			const { text } = await snapshot(body, {
				mode: "text",
				outline: true,
				query: "T12",
			});
			expect(text).toBe("T12");
		}
		for (const tail of [
			el("h2", {}, ["Other 981"]),
			el("iframe", {
				contentDocument: fakeDocument({ body: el("body", {}, [value()]) }),
			}),
			el("article", {}, [value()]),
		]) {
			const body = el("body", {}, [id(), tail]);
			const { text } = await snapshot(body, {
				mode: "text",
				outline: true,
				query: "T12",
			});
			expect(text).toBe("T12");
		}
	});

	it("嵌套列表和小节标题分隔上下文，不泄漏草稿或隐藏字段", async () => {
		const body = el("body", {}, [
			el("article", {}, [
				el("h2", {}, ["Previous"]),
				el("p", {}, ["Wrong 721"]),
				el("h2", {}, ["Current"]),
				el("p", {}, ["Ticket T12"]),
				el("textarea", { value: "secret" }, ["secret"]),
				el("p", { visible: false }, ["hidden"]),
				el("p", {}, ["Condition"]),
				el("p", {}, ["Code R42"]),
				el("ul", {}, [el("li", {}, ["Wrong 823"])]),
				el("h2", {}, ["Next"]),
				el("p", {}, ["Wrong 932"]),
			]),
		]);
		const { text } = await snapshot(body, {
			mode: "text",
			outline: true,
			query: "T12",
		});
		expect(text).toBe("## Current\nTicket T12\nCondition\nCode R42");
	});

	it("邻接长行本身也是命中时，窗口对准命中而非行首", async () => {
		const { text } = await snapshot(
			el("body", {}, [
				el("p", {}, ["Order"]),
				el("p", {}, [`${long}${long}Ref-803`]),
			]),
			{ mode: "text", outline: true, query: ["Order", "Ref-803"] },
		);
		expect(text).toContain("Ref-803");
		expect(text.match(/Ref-803/g)).toHaveLength(1);
	});

	it("补读全文仍分隔缺值记录，跨页后也不把下一项的值接到上一项", async () => {
		const body = el("body", {}, [
			el("li", {}, ["Ticket BX-12"]),
			el("li", {}, [el("p", {}, ["V-9381"]), el("p", {}, ["Ticket BX-13"])]),
		]);
		const args = { mode: "text", outline: true };
		const first = await snapshot(body, { ...args, limit: 13 });
		const second = await snapshot(body, { ...args, offset: first.nextOffset });
		expect(first.text + second.text).toBe(
			"Ticket BX-12\n\nV-9381\nTicket BX-13",
		);
		expect(second.truncated).toBe(false);
	});

	it("多条记录保留分界，筛选分页拼回相同结果", async () => {
		const body = el(
			"body",
			{},
			["T11", "T12", "T13"].map((id, i) =>
				el("article", {}, [
					el("p", {}, [id]),
					el("p", {}, [`Value ${80 + i}`]),
				]),
			),
		);
		const args = { mode: "text", outline: true, query: ["T11", "T13"] };
		const { text } = await snapshot(body, args);
		expect(text).toBe("T11\nValue 80\n\nT13\nValue 82");
		const first = await snapshot(body, { ...args, limit: 14 });
		const next = await snapshot(body, { ...args, offset: first.nextOffset });
		expect(first.text + next.text).toBe(text);
		expect(next.truncated).toBe(false);
	});

	it("多条记录补全会挤掉末条命中时，先保全所有命中", async () => {
		const body = el(
			"body",
			{},
			Array.from({ length: 10 }, (_, i) =>
				el("li", {}, [
					el("p", {}, [`Row ${i}`]),
					el("p", {}, ["Label"]),
					el("p", {}, ["context ".repeat(4)]),
				]),
			),
		);
		for (const mode of ["refs", "text"]) {
			const snapshotPage = await snapshot(body, {
				mode,
				outline: true,
				query: "Row",
				textChars: 200,
			});
			expect(snapshotPage.text).toContain("Row 9");
			expect(snapshotPage.text).not.toContain("context");
			expect(snapshotPage.truncated).not.toBe(true);
		}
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

	it("截断概览仍可见末尾回执，不覆盖精确查询或挤掉按钮", async () => {
		const body = el("body", {}, [
			el("button", {}, ["Review"]),
			el("button", {}, ["Review later"]),
			el("div", { attrs: { role: "status" } }, ["Page 2"]),
			el("div", { attrs: { role: "alert" } }, ["Review failed 409"]),
		]);
		const options = { maxElements: 2, overview: 120 };
		const result = await snapshot(body, options);
		expect(result.elements.map((e: { name: string }) => e.name)).toEqual([
			"Review",
			"Review later",
		]);
		expect(result.summary).toContain("alert: Review failed 409");
		expect(result.summary).toContain("status: Page 2");
		expect(result.summary.length).toBeLessThanOrEqual(options.overview);
		const one = await snapshot(body, { maxElements: 1, overview: 30 });
		expect(one.elements[0].name).toBe("Review");
		expect(one.summary).toContain("alert: Review failed 409");
		expect(one.summary.length).toBeLessThanOrEqual(30);
		expect(one.truncated).toBe(true);
		expect(result.hints.join(" ")).toContain("2 more elements omitted");
		const filtered = await snapshot(body, { maxElements: 1, query: "Review" });
		expect(filtered.elements[0].name).toBe("Review");
	});

	it("补回状态不应使长正文的开头整段消失", async () => {
		const result = await snapshot(
			el("body", {}, [
				el("button", {}, ["Submit"]),
				el("p", {}, [`Important condition: ${long}`]),
				el("div", { attrs: { role: "status" } }, ["Queued 7"]),
			]),
			{ overview: 100, maxElements: 1 },
		);
		expect(result.summary).toContain("Queued 7");
		expect(result.summary).toContain("Important condition:");
		expect(result.summary.length).toBeLessThanOrEqual(100);
		expect(result.truncated).toBe(true);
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
