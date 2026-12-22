import { expect, it } from "vitest";
import { nth } from "../../helpers/nth.ts";
import { CONFIG, harness, textOf } from "./harness.ts";

it("正文分页给出续读位置，网络起点透传，混用在过桥前拒绝", async () => {
	const { run, sent } = harness({
		reply: () => ({ mode: "text", text: "hi", truncated: true, nextOffset: 4 }),
	});
	const page = { mode: "text", query: "hi", offset: 2, limit: 2 };
	expect(textOf(await run("chrome_see", page))).toContain("[next offset=4]");
	expect(nth(sent, 0).params).toMatchObject(page);
	await run("chrome_see", { logs: "network", since: "action" });
	expect(nth(sent, 1).params).toMatchObject({ since: "action" });
	for (const bad of [
		{ offset: 1 },
		{ ...page, limit: 0 },
		{ ...page, ref: "e1" },
		{ logs: "console", since: "action" },
		{ logs: "network", request: "r1", since: "action" },
	]) {
		expect((await run("chrome_see", bad)).isError).toBe(true);
	}
	expect(sent).toHaveLength(2);
});

it("query 数组透传给快照和网络列表，空数组拒绝", async () => {
	const { run, sent } = harness({
		reply: (action) =>
			action === "page.snapshot"
				? { mode: "refs", elements: [] }
				: { records: [] },
	});
	const snapshot = await run("chrome_see", {
		query: ["save", "next"],
	});
	expect(snapshot.isError).toBeUndefined();
	expect(nth(sent, 0).params.query).toEqual(["save", "next"]);
	await run("chrome_see", { logs: "network", query: ["api", "AUTH"] });
	expect(nth(sent, 1).params.query).toEqual(["api", "AUTH"]);
	const bad = await run("chrome_see", { query: [] });
	expect(bad.details?.error).toMatchObject({ class: "bad_args" });
	expect(sent).toHaveLength(2);
});

it("refs 是默认模式，上限取配置", async () => {
	const { run, sent } = harness({
		reply: () => ({
			mode: "refs",
			url: "https://a",
			title: "A",
			summary: "hello",
			elements: [{ ref: "e1", tag: "button", name: "Go" }],
			hints: ["nothing else"],
			changes: { added: 0, removed: 0, updated: 0, lines: [] },
		}),
	});

	const result = await run("chrome_see", {});

	expect(nth(sent, 0).action).toBe("page.snapshot");
	expect(nth(sent, 0).params).toMatchObject({
		mode: "refs",
		maxElements: CONFIG.output.maxElements,
		textChars: CONFIG.output.textChars,
	});
	expect(textOf(result).split("\n")).toContain('  e1 button "Go"');
	expect(textOf(result)).toContain("hint: nothing else");
	expect(result.details).toMatchObject({
		mode: "refs",
		url: "https://a",
		title: "A",
	});
});

it("元素超过 output.refsChars 时裁掉，并说明是配置剪的", async () => {
	// 不说明的话模型会把「只看到 20 个」读成「页面只有 20 个」。
	const elements = Array.from({ length: 40 }, (_, index) => ({
		ref: `e${index + 1}`,
		tag: "button",
		name: `按钮 ${index}`,
		text: "x".repeat(300),
	}));
	const { run } = harness({
		reply: () => ({
			mode: "refs",
			url: "https://a",
			title: "A",
			elements,
			hints: ["nothing else"],
		}),
	});

	const result = await run("chrome_see", {});
	const text = textOf(result);
	const shown = text.split("\n").filter((line) => line.startsWith("  e"));

	expect(shown.length).toBeLessThan(elements.length);
	expect(text).toContain("hint: nothing else");
	expect(text).toContain(
		`hint: ${elements.length - shown.length} more elements omitted (output.refsChars=${CONFIG.output.refsChars}); narrow with query`,
	);
	expect(result.details?.elements).toHaveLength(shown.length);
});

it("query 结果同样按 output.refsChars 裁剪", async () => {
	const elements = Array.from({ length: 40 }, (_, index) => ({
		ref: `tok${index}e${index + 1}`,
		role: "button",
		name: `匹配 ${index}`,
		text: "x".repeat(300),
	}));
	const { run } = harness({
		reply: () => ({
			mode: "refs",
			url: "https://a",
			title: "A",
			elements,
		}),
	});

	const result = await run("chrome_see", { query: "匹配" });
	const text = textOf(result);
	const shown = text.split("\n").filter((line) => line.startsWith("  tok"));

	expect(shown.length).toBeLessThan(elements.length);
	expect(text).toContain(
		`hint: ${elements.length - shown.length} more elements omitted (output.refsChars=${CONFIG.output.refsChars}); narrow with query`,
	);
	expect(result.details?.elements).toHaveLength(shown.length);
});

it("元素在预算内时不加 hint", async () => {
	const { run } = harness({
		reply: () => ({
			mode: "refs",
			url: "https://a",
			title: "A",
			elements: [{ ref: "e1", tag: "button", name: "Go" }],
		}),
	});

	const result = await run("chrome_see", {});

	expect(textOf(result)).not.toContain("more elements omitted");
});

it("changes 模式把变更量放进 details", async () => {
	const { run } = harness({
		reply: () => ({
			mode: "changes",
			url: "https://a",
			title: "A",
			changes: { added: 1, removed: 0, updated: 0, lines: ['+ button "Go"'] },
		}),
	});

	const result = await run("chrome_see", { mode: "changes" });

	expect(textOf(result)).toContain("changed: +1 -0 ~0");
	expect(textOf(result)).toContain('+ button "Go"');
	expect(result.details).toMatchObject({
		mode: "changes",
		changes: { added: 1, removed: 0, updated: 0 },
	});
});

it("logs 走网络或控制台清单，不读快照", async () => {
	const { run, sent } = harness({
		reply: () => ({
			records: [
				{
					id: "r1",
					method: "GET",
					url: "https://a",
					status: 200,
					durationMs: 12,
				},
			],
		}),
	});

	const result = await run("chrome_see", {
		logs: "network",
		clear: true,
		query: "/api/",
	});

	expect(nth(sent, 0).action).toBe("page.network.list");
	expect(nth(sent, 0).params).toMatchObject({ clear: true, query: "/api/" });
	expect(textOf(result)).toBe("r1 200 GET https://a 12ms");
});

it("控制台日志按行输出并保留 note", async () => {
	const { run } = harness({
		reply: () => ({
			records: [{ level: "warn", text: "slow" }],
			note: "capture is off for this tab: detached",
		}),
	});

	const result = await run("chrome_see", { logs: "console" });

	expect(textOf(result)).toBe(
		"warn slow\nnote: capture is off for this tab: detached",
	);
});

it("日志详情超出正文预算时仍为 JSON", async () => {
	const { run } = harness({
		reply: () => ({
			responseBody: "x".repeat(40000),
			responseBodyTruncated: false,
		}),
	});
	const result = await run("chrome_see", { request: "r1" });
	expect(JSON.parse(textOf(result)).responseBodyTruncated).toBe(true);
	expect(result.details?.truncated).toBe(true);
});

it("logs 为空时说明没有记录", async () => {
	const { run } = harness({ reply: () => ({ records: [] }) });

	const result = await run("chrome_see", { logs: "console" });

	expect(textOf(result)).toBe("no records");
	expect(result.details).toMatchObject({ logs: "console", count: 0 });
});

it.each([
	[
		{ query: "Settings", logs: "console" },
		"choose a snapshot or logs, not both",
	],
	[{ mode: "text", request: "r1" }, "choose a snapshot or logs, not both"],
	[
		{ query: "api", logs: "network", request: "r1" },
		"choose a snapshot or logs, not both",
	],
	[{ clear: true }, "clear needs a log list"],
	[{ clear: false }, "clear needs a log list"],
	[{ logs: "network", request: "r1", clear: true }, "clear needs a log list"],
	[{ logs: "console", request: "r1" }, "request is only for network logs"],
])("拒绝混用字段 %j，且不发命令", async (params, message) => {
	const { run, sent } = harness();

	const result = await run("chrome_see", params);

	expect(textOf(result).split("\n")[0]).toBe(`bad_args: ${message}`);
	expect(sent).toEqual([]);
});

it("request 取单条请求详情", async () => {
	const { run, sent } = harness({
		reply: () => ({ url: "https://a", body: "x" }),
	});

	await run("chrome_see", { logs: "network", request: "r1" });

	expect(nth(sent, 0).action).toBe("page.network.get");
	expect(nth(sent, 0).params).toMatchObject({ requestId: "r1" });
});
