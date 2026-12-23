import { expect, it } from "vitest";
import { buildConfig } from "../../src/config/validate.ts";
import { denial } from "../e2e/policy.ts";
import { correct } from "../e2e/site.ts";

const url = "http://127.0.0.1:12345/task/";
const { tools } = buildConfig({}, ".", []);
const check = (...steps: unknown[][]) =>
	denial("browser", { steps }, url, tools);

it("模型测试只允许本地任务 URL 和页面控件", () => {
	expect(
		check(
			["open", url],
			["type", "搜索", "book", "Enter"],
			["wait", "结果", 1000],
			["text", "结果"],
		),
	).toBeUndefined();
	expect(denial("bash", {}, url, tools)).toBeDefined();
	for (const forbidden of [
		["open", `${url}other`],
		["go", "https://example.org"],
		["eval", "1"],
		["wait", "js:true"],
		["cdp", "Page.enable"],
		["upload", ["a"]],
		["shot"],
		["key", "Ctrl+L"],
		["type", "Search", "test", "Ctrl+L"],
		["close", 1],
	])
		expect(check(["open", url], forbidden)).toBeDefined();
});

it("最终答案和服务端事件都必须匹配，拒绝重复提交、错行点击和事件次序错误", () => {
	expect(correct("42", "42", ["submit"], ["submit"])).toBe(true);
	expect(correct("24", "42", ["submit"], ["submit"])).toBe(false);
	for (const actual of [[], ["other"], ["submit", "submit"]])
		expect(correct("42", "42", actual, ["submit"])).toBe(false);
	expect(correct("42", "42", ["child", "report"], ["report", "child"])).toBe(
		false,
	);
});
