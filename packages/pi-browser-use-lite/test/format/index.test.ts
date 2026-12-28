import { expect, it } from "vitest";
import { fitJson, logsText } from "../../src/format/index.ts";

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
