import { expect, it } from "vitest";
import {
	candidatesText,
	changedLine,
	errorText,
	fitJson,
	limitElements,
	logsText,
	openedLine,
	savedText,
	snapshotText,
	tabsText,
	valueText,
} from "../../src/format/index.ts";

it("AC12: 错误文本是固定两行", () => {
	expect(
		errorText({ class: "bad_args", message: "missing ref", hint: "add ref" }),
	).toBe("bad_args: missing ref\nhint: add ref");
});

it("AC12: 没有下一步时只留第一行", () => {
	expect(errorText({ class: "aborted", message: "cancelled", hint: "" })).toBe(
		"aborted: cancelled",
	);
});

it("变更量是三元组的计数", () => {
	expect(changedLine({ added: 1, removed: 0, updated: 2 })).toBe(
		"changed: +1 -0 ~2",
	);
});

it("AC9: 新开的标签单独一行，并给出下一轮的 tab id", () => {
	// 不带 id 时模型会为了拿 id 再调一次 chrome_tab list。
	expect(
		openedLine([{ id: 8, active: true, title: "黑猫道", url: "https://s" }]),
	).toBe("opened: +1 8 active 黑猫道 https://s (next: tab=8)");
	expect(
		openedLine([
			{ id: 8, title: "A", url: "https://a" },
			{ id: 9, title: "B", url: "https://b" },
		]),
	).toBe("opened: +2 (next: tab=<id>)\n  8 A https://a\n  9 B https://b");
});

it("fitJson 直接输出紧凑 JSON，不丢数据不标截断", () => {
	const value = { ok: 1 };
	expect(fitJson(value, 100).text).toBe('{"ok":1}');
	expect(fitJson(value, 8)).toEqual({ text: '{"ok":1}', truncated: false });
});

it("logsText 把控制台与网络清单压成行并保留说明", () => {
	expect(
		logsText(
			"console",
			[
				{ level: "error", text: "boom\nstack" },
				{ level: "log", text: "ready" },
			],
			undefined,
			200,
		),
	).toBe("error boom\\nstack\nlog ready");
	expect(
		logsText(
			"network",
			[
				{
					id: "r1",
					method: "GET",
					url: "https://a",
					status: 200,
					durationMs: 12,
				},
				{ id: "r2", method: "POST", url: "https://b", status: 500 },
			],
			"partial",
			200,
		),
	).toBe("r1 200 GET https://a 12ms\nr2 500 POST https://b\nnote: partial");
	expect(logsText("console", [], undefined, 200)).toBe("no records");
});

it("网络行区分等待、传输失败和已知的 HTTP 状态", () => {
	const row = { id: "r", method: "POST", url: "https://a" };
	expect(
		logsText(
			"network",
			[
				{ ...row, pending: true },
				{ ...row, failed: true },
				{ ...row, status: 200, failed: true },
				{ ...row, status: 409, pending: true },
				{ ...row, durationMs: 20 },
			],
			undefined,
			500,
		),
	).toBe(
		"r pending POST https://a\nr failed POST https://a\nr 200 POST https://a failed\nr 409 POST https://a pending\nr - POST https://a 20ms",
	);
});

it("logsText 超限时保留较新的记录并注明丢弃数量", () => {
	const records = Array.from({ length: 20 }, (_, index) => ({
		id: `r${index}`,
		method: "GET",
		url: `https://example.org/${index}`,
		status: 200,
	}));
	const text = logsText("network", records, undefined, 120);
	expect(text.length).toBeLessThanOrEqual(120);
	expect(text).toMatch(/^\[truncated: \d+ earlier records omitted\]\n/);
	expect(text).toContain("r19 ");
});

it("fitJson 缩短最长字符串，只更新已有的截断标记，不改原值", () => {
	const record = {
		requestBody: "ok",
		requestBodyTruncated: false,
		responseBody: '"\\'.repeat(500),
		responseBodyTruncated: false,
	};
	const cut = fitJson({ records: [record] }, 250);
	expect(cut.truncated).toBe(true);
	expect(cut.text.length).toBeLessThanOrEqual(250);
	expect(JSON.parse(cut.text)).toMatchObject({
		records: [
			{
				requestBody: "ok",
				requestBodyTruncated: false,
				responseBodyTruncated: true,
			},
		],
	});
	expect(record.responseBodyTruncated).toBe(false);
});

it("fitJson 剪掉最旧的数组项，不丢最新项", () => {
	const items = Array.from({ length: 100 }, (_, id) => ({ id }));
	const cut = fitJson({ items }, 120);
	const parsed = JSON.parse(cut.text);
	expect(parsed._truncated).toBeTruthy();
	expect(parsed.items.at(-1)).toEqual({ id: 99 });
	expect(cut.text.length).toBeLessThanOrEqual(120);
});

it("fitJson 对普通字符串、根数组和剪不动的对象也给合法 JSON", () => {
	expect(JSON.parse(fitJson("x".repeat(500), 10).text)).toMatch(/^x+…$/);
	expect(
		JSON.parse(
			fitJson(
				Array.from({ length: 50 }, (_, i) => i),
				30,
			).text,
		).at(-1),
	).toBe(49);
	expect(JSON.parse(fitJson({ ["a".repeat(500)]: 1 }, 40).text)).toEqual({
		_truncated: true,
	});
});

it("fitJson 按结构剪超长的 JSON 编码字符串，外层与二次解析都合法", () => {
	const encoded = JSON.stringify({
		ok: true,
		items: Array.from({ length: 200 }, (_, id) => ({
			id,
			text: `item ${id}`,
		})),
	});
	const cut = fitJson(encoded, 220);

	expect(cut.truncated).toBe(true);
	expect(cut.text.length).toBeLessThanOrEqual(220);
	const first = JSON.parse(cut.text);
	expect(typeof first).toBe("string");
	const second = JSON.parse(first);
	expect(second._truncated).toBe(true);
	expect(second.items.at(-1)).toEqual({ id: 199, text: "item 199" });
});

it("fitJson 先缩短字符串保住日志记录，并更新已有的截断标记", () => {
	const responseBody = JSON.stringify({
		items: Array.from({ length: 100 }, (_, id) => ({ id })),
	});
	const record = {
		id: "r1",
		url: "https://a",
		requestBody: "x".repeat(5_000),
		requestBodyTruncated: false,
		responseBody,
		responseBodyTruncated: false,
	};
	const cut = fitJson({ records: [record] }, 600);

	expect(cut.truncated).toBe(true);
	expect(cut.text.length).toBeLessThanOrEqual(600);
	const parsed = JSON.parse(cut.text);
	expect(parsed.records).toHaveLength(1);
	expect(parsed.records[0].requestBodyTruncated).toBe(true);
	expect(parsed.records[0].responseBodyTruncated).toBe(true);
	expect(() => JSON.parse(parsed.records[0].responseBody)).not.toThrow();
});

it("limitElements 按渲染后的行长度裁，整块不超过预算", () => {
	const elements = Array.from({ length: 12 }, (_, index) => ({
		ref: `e${index + 1}`,
		tag: "button",
		name: `按钮 ${index}`,
		text: "x".repeat(30),
	}));
	const budget = 300;

	const limited = limitElements(elements, budget);
	const text = snapshotText({ mode: "refs", elements: limited.elements });

	expect(limited.elements.length).toBeGreaterThan(0);
	expect(limited.elements.length).toBeLessThan(elements.length);
	expect(limited.omitted).toBe(elements.length - limited.elements.length);
	expect(text.length).toBeLessThanOrEqual(budget);
});

it("limitElements 预算再紧也留一条，不把清单清空", () => {
	const limited = limitElements(
		[{ ref: "e1", tag: "button", name: "x".repeat(500) }],
		10,
	);

	expect(limited.elements).toHaveLength(1);
	expect(limited.omitted).toBe(0);
});

it("limitElements 预算够时一条不少", () => {
	const elements = [{ ref: "e1", tag: "button", name: "Go" }];

	expect(limitElements(elements, 8_000)).toStrictEqual({
		elements,
		omitted: 0,
	});
});

it("AC11: 空标签列表回一句明文，不回空字符串", () => {
	// 空输出会被模型读成「工具没给结果」，接着猜「没有浏览器会话」。
	expect(tabsText([])).toBe("target: none\nno tabs in this session yet");
});

it("AC11: 同一份输入产出同一段文本", () => {
	const tabs = [{ id: 12, active: true, title: "Issues", url: "https://x" }];
	expect(tabsText(tabs)).toBe(tabsText(tabs));
});

it("值转文本：字符串原样，其余 JSON", () => {
	expect(valueText("hello")).toBe("hello");
	expect(valueText({ a: [1, 2] })).toBe('{"a":[1,2]}');
	expect(valueText(undefined)).toBe("null");
	expect(valueText(null)).toBe("null");
	expect(valueText(42)).toBe("42");
});

it("标签页清单首行标 target，每行一个标签", () => {
	const text = tabsText(
		[
			{ id: 12, active: true, title: "Issues", url: "https://a" },
			{ id: 7, title: "Docs", url: "https://b" },
		],
		7,
	);

	expect(text.split("\n")).toStrictEqual([
		"target: 7",
		"12 active Issues https://a",
		"7 target Docs https://b",
	]);
});

it("AC8: 候选只列 5 个并注明总数", () => {
	const tabs = Array.from({ length: 7 }, (_, index) => ({
		id: index + 1,
		title: `T${index + 1}`,
		url: `https://${index + 1}`,
	}));

	const text = candidatesText(tabs);

	expect(text.split("\n")).toHaveLength(6);
	expect(text).toContain("showing 5 of 7");
	expect(text).toContain("1 T1 https://1");
	expect(text).not.toContain("6 T6");
});

it("候选不超过上限时不注明总数", () => {
	const text = candidatesText([
		{ id: 1, title: "A", url: "https://a" },
		{ id: 2, title: "B", url: "https://b" },
	]);

	expect(text.split("\n")).toHaveLength(2);
	expect(text).not.toContain("showing");
});

it("截图每个文件一行", () => {
	expect(savedText(["/tmp/a.png", "/tmp/b.png"])).toBe(
		"Saved /tmp/a.png\nSaved /tmp/b.png",
	);
});
