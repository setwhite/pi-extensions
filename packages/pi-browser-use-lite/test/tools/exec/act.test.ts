import { expect, it, vi } from "vitest";
import { TOOL_SPECS } from "../../../src/tools/index.ts";
import { nth } from "../../helpers/nth.ts";
import { CONFIG, harness, textOf } from "./harness.ts";

it("AC9: wait 不传 timeout_ms 时按 15 秒", async () => {
	const { run, sent } = harness();

	await run("chrome_act", {
		action: "wait",
		kind: "selector",
		value: "#done",
	});

	expect(nth(sent, 0).action).toBe("page.waitFor");
	expect(nth(sent, 0).params.timeoutMs).toBe(15_000);
	expect(nth(sent, 0).timeoutMs).toBe(30_000);
});

it("AC13: 单次调用 30 秒，navigate 按配置加 2 秒", async () => {
	const { run, sent } = harness({
		reply: (action) =>
			action === "page.navigate" ? { id: 9, url: "https://a" } : {},
	});

	await run("chrome_act", { action: "click", ref: "e1" });
	await run("chrome_act", { action: "navigate", url: "https://a" });

	expect(nth(sent, 0).timeoutMs).toBe(30_000);
	expect(nth(sent, 1).timeoutMs).toBe(CONFIG.timing.navigateTimeoutMs + 2_000);
});

it("AC15: navigate 成功后记下 target", async () => {
	const { run, target } = harness({
		reply: () => ({ id: 9, url: "https://a" }),
	});

	const result = await run("chrome_act", {
		action: "navigate",
		url: "https://a",
	});

	expect(target.get()).toBe(9);
	expect(textOf(result).split("\n")[0]).toBe("ok: navigate https://a");
});

it("判定行与变更行", async () => {
	const { run } = harness({
		reply: () => ({ changed: { added: 1, removed: 0, updated: 2 } }),
	});

	const result = await run("chrome_act", { action: "click", ref: "e12" });

	expect(textOf(result).split("\n")).toStrictEqual([
		"ok: click ref=e12",
		"changed: +1 -0 ~2",
	]);
	expect(result.details).toMatchObject({
		ok: true,
		action: "click",
		changed: { added: 1, removed: 0, updated: 2 },
		ref: "e12",
	});
});

it("AC9: 动作顺带开的新标签在变更行之后报出来", async () => {
	const { run } = harness({
		reply: () => ({
			changed: { added: 0, removed: 0, updated: 0 },
			opened: [{ id: 8, active: true, title: "黑猫道", url: "https://s?q=x" }],
		}),
	});

	const result = await run("chrome_act", { action: "click", ref: "e9" });

	expect(textOf(result).split("\n")).toStrictEqual([
		"ok: click ref=e9",
		"changed: +0 -0 ~0",
		"opened: +1 8 * 黑猫道 https://s?q=x (next: tab=8)",
	]);
	expect(result.details?.opened).toStrictEqual([
		{ id: 8, active: true, title: "黑猫道", url: "https://s?q=x" },
	]);
});

it("AC3: see 在判定行与变更行之后附快照", async () => {
	const { run, sent } = harness({
		reply: (action) => {
			if (action === "page.click")
				return { changed: { added: 0, removed: 0, updated: 1 } };
			return { mode: "text", url: "https://a", title: "A", text: "body" };
		},
	});

	const result = await run("chrome_act", {
		action: "click",
		ref: "e1",
		see: "text",
	});

	expect(sent.map((item) => item.action)).toStrictEqual([
		"page.click",
		"page.snapshot",
	]);
	expect(nth(sent, 1).params.mode).toBe("text");
	expect(textOf(result).split("\n").slice(0, 2)).toStrictEqual([
		"ok: click ref=e1",
		"changed: +0 -0 ~1",
	]);
	expect(textOf(result)).toContain("body");
	expect(result.details?.snapshot).toStrictEqual({ mode: "text" });
});

it("AC2: batch 某步失败且没有 optional 时中止，并指出第几步", async () => {
	const { run, sent } = harness({
		reply: (_action, params) => {
			if (params.text === "boom") throw new Error("page_error: oops");
			return {};
		},
	});

	const result = await run("chrome_act", {
		action: "batch",
		steps: [
			{ action: "click", args: { ref: "e1" } },
			{ action: "type", args: { text: "boom" } },
			{ action: "click", args: { ref: "e3" } },
		],
	});

	expect(textOf(result).split("\n")[0]).toBe(
		"page_error: step 2 of 3 failed: oops",
	);
	expect(result.details?.error).toMatchObject({ class: "page_error" });
	expect(result.isError).toBe(true);
	expect(sent.map((item) => item.action)).toStrictEqual([
		"page.click",
		"page.type",
	]);
});

it("AC2: optional 的步骤失败不影响后续", async () => {
	const { run, sent } = harness({
		reply: (_action: unknown, params) => {
			if (params.text === "boom") throw new Error("page_error: oops");
			return {};
		},
	});

	const result = await run("chrome_act", {
		action: "batch",
		steps: [
			{ action: "type", args: { text: "boom" }, optional: true },
			{ action: "click", args: { ref: "e3" } },
		],
	});

	expect(result.isError).toBeUndefined();
	expect(textOf(result)).toContain("step 1 of 2 skipped");
	expect(sent.map((item) => item.action)).toStrictEqual([
		"page.type",
		"page.click",
	]);
});

it("AC4: batch 超过 50 步报 bad_args，且不发任何命令", async () => {
	const { run, sent } = harness();
	const steps = Array.from({ length: 51 }, () => ({
		action: "click",
		args: { ref: "e1" },
	}));

	const result = await run("chrome_act", { action: "batch", steps });

	expect(textOf(result).split("\n")[0]).toBe(
		"bad_args: batch takes at most 50 steps, got 51",
	);
	expect(sent).toStrictEqual([]);
});

it("AC5: 扩展报未授权时锁定的信封", async () => {
	const { run } = harness({
		reply: () => {
			throw new Error("locked: browser control is locked");
		},
	});

	const result = await run("chrome_act", { action: "click", ref: "e1" });

	const lines = textOf(result).split("\n");
	expect(nth(lines, 0).startsWith("locked:")).toBe(true);
	expect(nth(lines, 1).startsWith("hint:")).toBe(true);
	expect(result.details?.error).toMatchObject({ class: "locked" });
});

it("扩展没连上时报 extension_missing，不发命令", async () => {
	const { run, sent } = harness({ connected: false });

	const result = await run("chrome_act", { action: "click", ref: "e1" });

	expect(textOf(result).split("\n")[0]).toBe(
		"extension_missing: no extension is polling 127.0.0.1:17318; the extension and pi must use the same port",
	);
	expect(sent).toStrictEqual([]);
});

it("eval 省掉超长字段时把 note 放进正文", async () => {
	const note = "data omitted (200 chars); use chrome_vision to look at images";
	const { run } = harness({ reply: () => ({ value: { src: "x" }, note }) });

	const result = await run("chrome_act", { action: "eval", js: "img" });

	expect(textOf(result).split("\n").at(-1)).toBe(note);
	expect(result.details).toMatchObject({ value: { src: "x" } });
});

it("eval 返回值超过 output.evalChars 时截断并标 details.truncated", async () => {
	const big = "x".repeat(CONFIG.output.evalChars + 500);
	const { run } = harness({ reply: () => ({ value: big }) });

	const result = await run("chrome_act", { action: "eval", js: "big()" });

	expect(textOf(result)).toContain(
		"[eval output cut at 4000 characters: 500 more dropped;",
	);
	expect(result.details).toMatchObject({
		ok: true,
		action: "eval",
		truncated: true,
	});
});

it("短 eval 结果不截断，也不标 truncated", async () => {
	const { run } = harness({ reply: () => ({ value: "ok" }) });

	const result = await run("chrome_act", { action: "eval", js: "1" });

	expect(textOf(result).split("\n").at(-1)).toBe("ok");
	expect(result.details?.truncated).toBeUndefined();
});

it("缺定位方式时报 bad_args", async () => {
	const { run, sent } = harness();

	const result = await run("chrome_act", { action: "click" });

	expect(textOf(result).split("\n")[0]).toBe(
		"bad_args: click needs ref, selector or x with y",
	);
	expect(sent).toStrictEqual([]);
});

it("AC10: chrome_act 的默认规则里有一条讲 see 多花 token", () => {
	const rule = TOOL_SPECS.chrome_act.promptGuidelines.find(
		(line) => line.includes("see") && line.includes("token"),
	);

	expect(rule).toBeDefined();
});

it("AC4: batch 的步骤不能再是 batch", async () => {
	const { run, sent } = harness();

	const result = await run("chrome_act", {
		action: "batch",
		steps: [
			{ action: "click", args: { ref: "e1" } },
			{ action: "batch", args: { steps: [] } },
		],
	});

	expect(textOf(result).split("\n")[0]).toBe(
		"bad_args: step 2 of 2 cannot be a batch step",
	);
	expect(result.details?.error).toMatchObject({ class: "bad_args" });
	expect(sent).toStrictEqual([]);
});

it("steps 的 action 不放 batch", () => {
	const parameters = TOOL_SPECS.chrome_act.parameters as {
		properties: {
			steps: { items: { properties: { action: { enum: string[] } } } };
		};
	};
	const actions = parameters.properties.steps.items.properties.action.enum;

	expect(actions).not.toContain("batch");
	expect(actions).toContain("navigate");
	expect(actions).toContain("wait");
});

it("AC2: 子步骤没写 tab 时继承顶层的 tab", async () => {
	const { run, sent } = harness({
		reply: (action) =>
			action === "tab.list"
				? {
						tabs: [
							{ id: 8, active: true, title: "eight", url: "https://8/" },
							{ id: 9, active: false, title: "nine", url: "https://9/" },
						],
					}
				: {},
	});

	const result = await run("chrome_act", {
		action: "batch",
		tab: "8",
		steps: [
			{ action: "click", args: { ref: "e1" } },
			{ action: "click", args: { ref: "e2", tab: "9" } },
		],
	});

	expect(result.isError).toBeUndefined();
	expect(textOf(result).split("\n")[0]).toBe("ok: batch 2 steps");
	expect(sent.map((item) => item.action)).toStrictEqual([
		"tab.list",
		"page.click",
		"tab.list",
		"page.click",
	]);
	expect(nth(sent, 1).params.tabId).toBe(8);
	expect(nth(sent, 3).params.tabId).toBe(9);
});

it("AC2: 顶层与子步骤都没写 tab 时不给扩展塞 tabId", async () => {
	const { run, sent } = harness();

	await run("chrome_act", {
		action: "batch",
		steps: [{ action: "click", args: { ref: "e1" } }],
	});

	expect(nth(sent, 0).params).not.toHaveProperty("tabId");
});

it("AC3: batch 结束后支持顶层 see", async () => {
	const { run, sent } = harness({
		reply: (action) =>
			action === "page.snapshot"
				? { mode: "text", url: "https://a", title: "A", text: "body" }
				: { changed: { added: 0, removed: 0, updated: 1 } },
	});

	const result = await run("chrome_act", {
		action: "batch",
		see: "text",
		steps: [{ action: "click", args: { ref: "e1" } }],
	});

	expect(sent.map((item) => item.action)).toStrictEqual([
		"page.click",
		"page.snapshot",
	]);
	expect(nth(sent, 1).params.mode).toBe("text");
	expect(textOf(result)).toContain("body");
	expect(result.details?.snapshot).toStrictEqual({ mode: "text" });
});

it("AC2: batch 里 navigate 的超时被剩余预算夹住", async () => {
	const clock = { now: 0 };
	vi.spyOn(Date, "now").mockImplementation(() => clock.now);
	const { run, sent } = harness({
		reply: (action) => {
			// 第一步花掉 29 秒，第二步只剩 1 秒预算。
			if (action === "page.click") clock.now += 29_000;
			return action === "page.navigate" ? { id: 9 } : {};
		},
	});

	await run("chrome_act", {
		action: "batch",
		steps: [
			{ action: "click", args: { ref: "e1" } },
			{ action: "navigate", args: { url: "https://a" } },
		],
	});

	expect(nth(sent, 1).action).toBe("page.navigate");
	expect(nth(sent, 1).timeoutMs).toBe(1_000);
	expect(nth(sent, 1).params.timeoutMs).toBe(1_000);
});

it("AC9: batch 里 wait 的等待超时被剩余预算夹住，kind 与 value 不变", async () => {
	const clock = { now: 0 };
	vi.spyOn(Date, "now").mockImplementation(() => clock.now);
	const { run, sent } = harness({
		reply: (action) => {
			if (action === "page.click") clock.now += 29_000;
			return {};
		},
	});

	await run("chrome_act", {
		action: "batch",
		steps: [
			{ action: "click", args: { ref: "e1" } },
			{
				action: "wait",
				args: { kind: "selector", value: "#done", timeout_ms: 15_000 },
			},
		],
	});

	expect(nth(sent, 1).action).toBe("page.waitFor");
	expect(nth(sent, 1).params).toMatchObject({
		kind: "selector",
		value: "#done",
		timeoutMs: 1_000,
	});
	expect(nth(sent, 1).timeoutMs).toBe(1_000);
});

it("AC2: batch 的预算用尽时停在下一步并报 timeout", async () => {
	const clock = { now: 0 };
	vi.spyOn(Date, "now").mockImplementation(() => clock.now);
	const { run, sent } = harness({
		reply: () => {
			clock.now += 31_000;
			return {};
		},
	});

	const result = await run("chrome_act", {
		action: "batch",
		steps: [
			{ action: "click", args: { ref: "e1" } },
			{ action: "click", args: { ref: "e2" } },
		],
	});

	expect(textOf(result).split("\n")[0]).toBe(
		"timeout: batch ran out of its budget at step 2 of 2",
	);
	expect(result.details?.error).toMatchObject({ class: "timeout" });
	expect(sent.map((item) => item.action)).toStrictEqual(["page.click"]);
});
