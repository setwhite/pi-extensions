import { expect, it } from "vitest";
import { nth } from "../../helpers/nth.ts";
import { harness, textOf } from "./harness.ts";

const TABS = [
	{
		id: 12,
		active: true,
		title: "Issues",
		url: "https://github.com/pi/issues",
	},
	{ id: 13, title: "Issue 7", url: "https://github.com/pi/issues/7" },
	{ id: 14, title: "Docs", url: "https://pi.dev/docs" },
];

it("list 每行一个标签", async () => {
	const { run } = harness({ reply: () => ({ tabs: TABS }) });

	const result = await run("chrome_tab", { action: "list" });

	expect(textOf(result).split("\n")).toStrictEqual([
		"target: none",
		"12 active Issues https://github.com/pi/issues",
		"13 Issue 7 https://github.com/pi/issues/7",
		"14 Docs https://pi.dev/docs",
	]);
	expect(result.details?.tabs).toStrictEqual(TABS);
});

it("数字只匹配 id，失效后不回退到其他标签的 URL 或标题", async () => {
	const { run, sent } = harness({ reply: () => ({ tabs: TABS }) });
	const result = await run("chrome_tab", { action: "close", tab: "7" });
	expect(result.details?.error).toMatchObject({ class: "tab_not_found" });
	expect(sent.map((item) => item.action)).toEqual(["tab.list"]);
	const exact = harness({ reply: () => ({ tabs: [...TABS, { id: 7 }] }) });
	await exact.run("chrome_tab", { action: "close", tab: "7" });
	expect(exact.sent[1]).toMatchObject({
		action: "tab.close",
		params: { tabId: 7 },
	});
});

it("裁剪长标题与 URL 时仍显示后续标签", async () => {
	const { run } = harness({
		reply: () => ({
			tabs: [
				{ id: 3, title: "t".repeat(33000), url: "u".repeat(33000) },
				...TABS,
			],
		}),
	});
	const result = await run("chrome_tab", { action: "list" });
	expect(textOf(result)).toContain("14 Docs");
	expect(textOf(result).length).toBeLessThan(500);
});

it("AC7: tab 命中两个时返回 tab_ambiguous 并列出两个候选", async () => {
	const { run } = harness({ reply: () => ({ tabs: TABS }) });

	const result = await run("chrome_tab", { action: "close", tab: "issues" });

	const lines = textOf(result).split("\n");
	expect(lines[0]).toBe('tab_ambiguous: tab "issues" matches 2 tabs');
	expect(lines[1]).toMatch(/^hint: /);
	expect(textOf(result)).toContain("12 active Issues");
	expect(textOf(result)).toContain("13 Issue 7");
	expect(textOf(result)).not.toContain("14 Docs");
	expect(result.details?.error).toMatchObject({ class: "tab_ambiguous" });
});

it("AC8: 命中超过 5 个时只列 5 个并注明总数", async () => {
	const many = Array.from({ length: 8 }, (_, index) => ({
		id: index + 1,
		title: `Tab ${index + 1}`,
		url: "https://x",
	}));
	const { run } = harness({ reply: () => ({ tabs: many }) });

	const result = await run("chrome_tab", { action: "switch", tab: "x" });

	expect(textOf(result)).toContain("showing 5 of 8 candidates:");
	expect(textOf(result)).toContain("5 Tab 5");
	expect(textOf(result)).not.toContain("6 Tab 6");
});

it("tab 命中 0 个时返回 tab_not_found 与全部候选", async () => {
	const { run } = harness({ reply: () => ({ tabs: TABS }) });

	const result = await run("chrome_tab", { action: "close", tab: "nope" });

	expect(textOf(result).split("\n")[0]).toBe(
		'tab_not_found: no tab matches "nope"',
	);
	expect(result.details?.error).toMatchObject({ class: "tab_not_found" });
});

it("按 id 精确解析，switch 只传 tabId 并切默认 target", async () => {
	const { run, sent, target } = harness({ reply: () => ({ tabs: TABS }) });

	await run("chrome_tab", { action: "switch", tab: "14" });

	expect(sent.map((item) => item.action)).toStrictEqual([
		"tab.list",
		"tab.activate",
	]);
	expect(nth(sent, 1).params).toStrictEqual({ sessionKey: "s1", tabId: 14 });
	expect(target.get()).toBe(14);
});

it("switch 失败时不改默认 target", async () => {
	const { run, target } = harness({
		reply: (action) => {
			if (action === "tab.list") return { tabs: TABS };
			throw new Error("page_error: cannot activate");
		},
	});
	target.set(12);

	const result = await run("chrome_tab", { action: "switch", tab: "14" });

	expect(result.details?.error).toMatchObject({ class: "page_error" });
	expect(target.get()).toBe(12);
});

it("new 和 switch 成功后附结构化 see，list 与 close 拒绝 see", async () => {
	const { run, sent, target } = harness({
		reply: (action) => {
			if (action === "tab.list") return { tabs: TABS };
			if (action === "tab.activate")
				return { id: 14, title: "Docs", url: "https://pi.dev/docs" };
			if (action === "tab.new")
				return { id: 21, url: "https://new", title: "New" };
			if (action === "page.snapshot")
				return { mode: "refs", url: "https://new", elements: [] };
			return {};
		},
	});

	const opened = await run("chrome_tab", {
		action: "new",
		url: "https://new",
		see: { mode: "refs", query: ["a", "b"] },
	});
	expect(opened.isError).toBeUndefined();
	expect(target.get()).toBe(21);
	expect(sent.map((item) => item.action)).toStrictEqual([
		"tab.new",
		"page.snapshot",
	]);
	expect(sent[1]?.params).toMatchObject({
		mode: "refs",
		query: ["a", "b"],
	});
	expect(opened.details?.snapshot).toStrictEqual({ mode: "refs" });

	const switched = await run("chrome_tab", {
		action: "switch",
		tab: "14",
		see: "text",
	});
	expect(switched.isError).toBeUndefined();
	expect(sent.at(-1)?.action).toBe("page.snapshot");
	expect(sent.at(-1)?.params).toMatchObject({ mode: "text" });

	const before = sent.length;
	for (const action of ["list", "close"] as const) {
		const rejected = await run("chrome_tab", {
			action,
			...(action === "close" ? { tab: "14" } : {}),
			see: "refs",
		});
		expect(rejected.details?.error).toMatchObject({ class: "bad_args" });
	}
	expect(sent).toHaveLength(before);
});

it("AC15: new 成功后记下 target", async () => {
	const { run, sent, target } = harness({
		reply: () => ({ id: 21, url: "https://new", title: "", active: false }),
	});

	const result = await run("chrome_tab", { action: "new", url: "https://new" });

	expect(nth(sent, 0).params).toStrictEqual({
		sessionKey: "s1",
		url: "https://new",
		timeoutMs: 15_000,
	});
	expect(nth(sent, 0).timeoutMs).toBe(17_000);
	expect(target.get()).toBe(21);
	expect(textOf(result)).toBe("ok: new 21 https://new");
});

it.each(["switch", "close"])("%s 仍拒绝空白 tab", async (action) => {
	const { run, sent } = harness();
	for (const tab of ["", "  "]) {
		expect(textOf(await run("chrome_tab", { action, tab }))).toContain(
			"bad_args:",
		);
	}
	expect(sent).toHaveLength(0);
});

it("close 关掉当前 target 时清掉宿主 target，关其他标签保留", async () => {
	const { run, target } = harness({
		reply: (action) =>
			action === "tab.list" ? { tabs: TABS } : { closed: 12 },
	});

	target.set(12);
	await run("chrome_tab", { action: "close", tab: "12" });
	expect(target.get()).toBeUndefined();

	target.set(12);
	await run("chrome_tab", { action: "close", tab: "14" });
	expect(target.get()).toBe(12);
});

it.each(["", "  "])("可选 tab %j 直接用会话目标", async (tab) => {
	const { run, sent } = harness();
	await run("chrome_act", { action: "click", ref: "e1", tab });
	await run("chrome_cdp", { method: "Page.enable", tab });
	expect(sent.map((item) => item.action)).toEqual(["page.click", "cdp.call"]);
});

it("switch 缺 tab 时报 bad_args", async () => {
	const { run, sent } = harness();

	const result = await run("chrome_tab", { action: "switch" });

	expect(textOf(result).split("\n")[0]).toBe("bad_args: switch needs tab");
	expect(sent).toStrictEqual([]);
});
