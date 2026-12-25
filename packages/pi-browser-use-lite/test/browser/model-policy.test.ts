import { expect, it } from "vitest";
import { buildConfig } from "../../src/config/validate.ts";
import { denial } from "../e2e/policy.ts";
import { correct, startSite, tasks } from "../e2e/site.ts";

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
			["eval", "document.links[0].href"],
			["go", `${url}search?q=book`],
		),
	).toBeUndefined();
	expect(denial("bash", {}, url, tools)).toBeDefined();
	for (const forbidden of [
		["go", "https://example.org"],
		["eval", "document.forms[0].submit()"],
		["eval", "fetch('api/save')"],
		["wait", "js:document.links[0].click()"],
		["cdp", "Page.enable"],
		["upload", ["a"]],
		["shot"],
		["key", "Ctrl+L"],
		["type", "Search", "test", "Ctrl+L"],
	])
		expect(check(["open", url], forbidden)).toBeDefined();
});

it("最终答案和服务端事件都必须匹配，拒绝重复提交、错行点击和事件次序错误", () => {
	const task = {
		must: ["42", /1\s*分/],
		mustNot: ["OLD"],
		events: ["open", "save"],
	};
	const done = ["open", "save"];
	expect(correct("编号 42，1 分钟", done, task)).toBe(true);
	for (const answer of ["编号 24，1 分钟", "编号 42", "42，1 分，不是 OLD"])
		expect(correct(answer, done, task)).toBe(false);
	const again = { ...task, repeatable: true };
	expect(correct("42，1 分", [...done, "save"], again)).toBe(true);
	expect(correct("42，1 分", [...done, "delete"], again)).toBe(false);
	for (const events of [[], ["open"], ["save", "open"], [...done, "save"]])
		expect(correct("42，1 分", events, task)).toBe(false);
});

it.each(tasks)("%s 的首页不泄露答案", async (task) => {
	const site = await startSite(task);
	try {
		const html = await (await fetch(site.url)).text();
		expect(html).toContain("<title>");
		expect(correct(html, site.scenario.events, site.scenario)).toBe(false);
	} finally {
		await site.close();
	}
});
