import { expect, it, vi } from "vitest";
import { BridgeError } from "../../../src/protocol/index.ts";
import { TOOL_SPECS } from "../../../src/tools/index.ts";
import { nth } from "../../helpers/nth.ts";
import { CONFIG, harness, textOf } from "./harness.ts";

it("AC9: wait 不传 timeout 时按 15 秒", async () => {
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

it("eval 的求值期限独立于桥和整批预算", async () => {
	const { run, sent } = harness();
	await run("chrome_act", { action: "eval", js: "1", timeout: 45_000 });
	expect(sent[0]).toMatchObject({
		params: { timeoutMs: 45_000 },
		timeoutMs: 47_000,
	});
	await run("chrome_act", {
		action: "batch",
		steps: [{ action: "eval", js: "1", timeout: 45_000 }],
	});
	expect(nth(sent, 1).params.timeoutMs).toBeLessThanOrEqual(30_000);
});

it.each([
	{ action: "scroll", ref: "e1", selector: "#a" },
	{ action: "upload", paths: ["/tmp/a"], ref: "e1", selector: "#a" },
	{ action: "eval", js: "1", timeout: 0 },
])("预检拒绝非法定位或期限 %j", async (params) => {
	const { run, sent } = harness();
	const result = await run("chrome_act", { ...params, tab: "7" });
	expect(result.details?.error).toMatchObject({ class: "bad_args" });
	expect(sent).toEqual([]);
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

it("点击打开的新标签会同步宿主 target，并带上等加载的超时", async () => {
	const { run, sent, target } = harness({
		reply: () => ({
			adopted: 22,
			opened: [{ id: 22, active: true, title: "New", url: "https://new/" }],
		}),
	});
	target.set(7);

	const result = await run("chrome_act", { action: "click", ref: "e1" });

	expect(nth(sent, 0).params).toMatchObject({
		openedTimeoutMs: CONFIG.timing.navigateTimeoutMs,
	});
	expect(target.get()).toBe(22);
	expect(textOf(result)).toContain("opened: +1");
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
		"ok: click e12",
		"changed: +1 -0 ~2",
	]);
	expect(result.details).toMatchObject({
		ok: true,
		action: "click",
		changed: { added: 1, removed: 0, updated: 2 },
		ref: "e12",
	});
});

it("单步动作直接带出变更行，batch 步骤不展开", async () => {
	const { run } = harness({
		reply: () => ({
			changed: {
				added: 1,
				removed: 0,
				updated: 0,
				lines: ['+ a1 button "New"'],
			},
		}),
	});

	const single = await run("chrome_act", { action: "click", ref: "e1" });
	expect(textOf(single).split("\n")).toStrictEqual([
		"ok: click e1",
		"changed: +1 -0 ~0",
		'  + a1 button "New"',
	]);
	expect(single.details?.changed).toMatchObject({
		lines: ['+ a1 button "New"'],
	});

	const batch = await run("chrome_act", {
		action: "batch",
		steps: [{ action: "click", ref: "e1" }],
	});
	expect(textOf(batch)).toContain("changed: +1 -0 ~0");
	expect(textOf(batch).split("\n")).not.toContain('  + a1 button "New"');
});

it("see=changes 时快照自带变更块，不重复变更头", async () => {
	const { run } = harness({
		reply: (action) =>
			action === "page.click"
				? {
						changed: {
							added: 1,
							removed: 0,
							updated: 0,
							lines: ['+ a1 button "New"'],
						},
					}
				: {
						mode: "changes",
						url: "https://a",
						title: "A",
						changes: {
							added: 1,
							removed: 0,
							updated: 0,
							lines: ['+ a1 button "New"'],
						},
					},
	});

	const result = await run("chrome_act", {
		action: "click",
		ref: "e1",
		see: "changes",
	});
	const text = textOf(result);
	expect(text.match(/changed:/g)).toHaveLength(1);
	expect(text).toContain('+ a1 button "New"');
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
		"ok: click e9",
		"opened: +1 8 active 黑猫道 https://s?q=x (next: tab=8)",
	]);
	expect(result.details?.opened).toStrictEqual([
		{ id: 8, active: true, title: "黑猫道", url: "https://s?q=x" },
	]);
});

it("type 不回显输入值，无变化时只留判定行", async () => {
	const { run } = harness({
		reply: () => ({ changed: { added: 0, removed: 0, updated: 0 } }),
	});
	const result = await run("chrome_act", {
		action: "type",
		text: "secret".repeat(200),
	});
	expect(textOf(result)).toBe("ok: type");
	expect(textOf(result).length).toBeLessThanOrEqual(80);
	expect(JSON.stringify(result)).not.toContain("secret");
});

it("带 see 时直接使用扩展附回的快照", async () => {
	const { run, sent } = harness({
		reply: () => ({ snapshot: { mode: "text", text: "done" } }),
	});
	const result = await run("chrome_act", {
		action: "click",
		ref: "e1",
		see: "text",
	});
	expect(sent).toHaveLength(1);
	expect(sent[0]?.params.snapshot).toMatchObject({
		mode: "text",
		textChars: CONFIG.output.textChars,
	});
	expect(textOf(result)).toContain("done");
});

it.each(["inline", "separate", "batch"])(
	"动作已生效后快照失败不提示重试：%s",
	async (mode) => {
		const { run, sent } = harness({
			reply: (action) => {
				if (action === "page.snapshot")
					throw new Error("page_error: context gone");
				return mode === "inline" ? { snapshotError: "context gone" } : {};
			},
		});
		const step = { action: "click", ref: "e1" };
		const result = await run("chrome_act", {
			...(mode === "batch" ? { action: "batch", steps: [step] } : step),
			see: "refs",
		});
		expect(textOf(result)).toContain("ok: click e1");
		expect(textOf(result)).toContain("snapshot unavailable: context gone");
		expect(result.details).toMatchObject({
			ok: true,
			snapshotError: "context gone",
		});
		expect(sent).toHaveLength(mode === "inline" ? 1 : 2);
	},
);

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
		"ok: click e1",
		"changed: +0 -0 ~1",
	]);
	expect(textOf(result)).toContain("body");
	expect(result.details?.snapshot).toStrictEqual({ mode: "text" });
});

it("batch 的步骤直接用单步字段", async () => {
	const { run, sent } = harness();

	const result = await run("chrome_act", {
		action: "batch",
		steps: [{ action: "click", ref: "e1" }],
	});

	expect(result.isError).toBeUndefined();
	expect(nth(sent, 0).params.ref).toBe("e1");
});

it("type 可先点定位目标再输入", async () => {
	const { run, sent } = harness();
	const result = await run("chrome_act", {
		action: "type",
		text: "abc",
		ref: "e1",
	});

	expect(result.isError).toBeUndefined();
	expect(nth(sent, 0).action).toBe("page.type");
	expect(nth(sent, 0).params).toMatchObject({
		ref: "e1",
		text: "abc",
		key: undefined,
	});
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
			{ action: "click", ref: "e1" },
			{ action: "type", text: "boom" },
			{ action: "click", ref: "e3" },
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
			{ action: "type", text: "boom", optional: true },
			{ action: "click", ref: "e3" },
		],
	});

	expect(result.isError).toBeUndefined();
	expect(textOf(result)).toContain("step 1 of 2 skipped");
	expect(textOf(result)).toContain("completed: 1/2; skipped: 1");
	expect(result.details).toMatchObject({ completed: 1, skipped: 1 });
	expect(sent.map((item) => item.action)).toStrictEqual([
		"page.type",
		"page.click",
	]);
});

it("optional 不跳过结果未知的步骤", async () => {
	const { run, sent } = harness({
		reply: (action) => {
			if (action === "page.type")
				throw new BridgeError("timeout", "type timed out", "unknown");
			return {};
		},
	});

	const result = await run("chrome_act", {
		action: "batch",
		steps: [
			{ action: "type", text: "x", optional: true },
			{ action: "click", ref: "e3" },
		],
	});

	expect(result.isError).toBe(true);
	expect(result.details?.error).toMatchObject({
		class: "timeout",
		execution: "unknown",
	});
	expect(textOf(result)).toContain("step 1 of 2 failed");
	expect(textOf(result)).toContain("completed: 0/2; failed: step 1");
	expect(sent.map((item) => item.action)).toStrictEqual(["page.type"]);
});

it("batch 失败时保留已完成步骤和失败位置", async () => {
	const { run, sent } = harness({
		reply: (action, params) => {
			if (action === "page.type" && params.text === "boom")
				throw new Error("page_error: oops");
			return {};
		},
	});

	const result = await run("chrome_act", {
		action: "batch",
		steps: [
			{ action: "click", ref: "e1" },
			{ action: "type", text: "boom" },
			{ action: "click", ref: "e3" },
		],
	});

	const lines = textOf(result).split("\n");
	expect(lines[0]).toBe("page_error: step 2 of 3 failed: oops");
	expect(lines).toContain("completed: 1/3; failed: step 2");
	expect(textOf(result)).toContain("ok: click e1");
	expect(sent.map((item) => item.action)).toStrictEqual([
		"page.click",
		"page.type",
	]);
});

it("label 唯一命中时先用快照换成 ref 再动作", async () => {
	const { run, sent } = harness({
		reply: (action) => {
			if (action === "page.snapshot")
				return {
					mode: "refs",
					elements: [
						{ ref: "e5", tag: "button", name: "Save", text: "save" },
						{ ref: "e6", tag: "button", name: "Cancel", text: "cancel" },
					],
				};
			return {};
		},
	});

	const result = await run("chrome_act", {
		action: "click",
		label: "SaVe",
	});

	expect(result.isError).toBeUndefined();
	expect(nth(sent, 0).action).toBe("page.snapshot");
	expect(nth(sent, 0).params.query).toBe("SaVe");
	expect(nth(sent, 1).action).toBe("page.click");
	expect(nth(sent, 1).params.ref).toBe("e5");
});

it("label 命中多个时返回候选与 ref，不点击", async () => {
	const { run, sent } = harness({
		reply: () => ({
			mode: "refs",
			elements: [
				{ ref: "e1", tag: "button", name: "Save", text: "Save" },
				{ ref: "e2", tag: "button", name: "Save", text: "Save draft" },
			],
		}),
	});

	const result = await run("chrome_act", {
		action: "click",
		label: "save",
	});

	expect(result.isError).toBe(true);
	expect(result.details?.error).toMatchObject({ class: "bad_args" });
	expect(textOf(result)).toContain("matches 2 elements");
	expect(textOf(result)).toContain('e1 button "Save"');
	expect(textOf(result)).toContain('e2 button "Save" "Save draft"');
	expect(sent.map((item) => item.action)).toStrictEqual(["page.snapshot"]);
});

it("结构化 see 把查询参数交给动作内联快照", async () => {
	const { run, sent } = harness({
		reply: () => ({ snapshot: { mode: "refs", elements: [] } }),
	});

	const result = await run("chrome_act", {
		action: "click",
		ref: "e1",
		see: { mode: "refs", query: ["save", "next"] },
	});

	expect(result.isError).toBeUndefined();
	expect(sent).toHaveLength(1);
	expect(sent[0]?.params.snapshot).toMatchObject({
		mode: "refs",
		query: ["save", "next"],
	});
});

it("结构化 see 的 selector 改走外部快照", async () => {
	const { run, sent } = harness({
		reply: (action) =>
			action === "page.snapshot"
				? {
						mode: "refs",
						elements: [],
						summary: "",
					}
				: { changed: { added: 0, removed: 0, updated: 0 } },
	});

	const result = await run("chrome_act", {
		action: "click",
		ref: "e1",
		see: { mode: "text", query: ["a", "b"], selector: "#main" },
	});

	expect(result.isError).toBeUndefined();
	expect(sent.map((item) => item.action)).toStrictEqual([
		"page.click",
		"page.snapshot",
	]);
	expect(nth(sent, 1).params).toMatchObject({
		mode: "text",
		query: ["a", "b"],
		selector: "#main",
	});
});

it.each([
	{ mode: "bad" },
	{ query: [] },
	{ query: [1] },
	{ selector: "  " },
	{ mode: "refs", offset: 1 },
])("拒绝非法 see %j，不发命令", async (see) => {
	const { run, sent } = harness();
	const result = await run("chrome_act", { action: "click", ref: "e1", see });
	expect(result.details?.error).toMatchObject({ class: "bad_args" });
	expect(sent).toStrictEqual([]);
});

it("AC4: batch 超过 50 步报 bad_args，且不发任何命令", async () => {
	const { run, sent } = harness();
	const steps = Array.from({ length: 51 }, () => ({
		action: "click",
		ref: "e1",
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

it("scroll 把目标标签、位移和步数交给扩展", async () => {
	const { run, sent } = harness({ reply: () => ({ tabs: [{ id: 7 }] }) });
	await run("chrome_act", { action: "scroll", tab: "7", dx: -20, dy: 300 });
	expect(sent[1]).toMatchObject({
		action: "page.scroll",
		params: { tabId: 7, dx: -20, dy: 300, steps: CONFIG.input.scrollSteps },
	});
});

it("滚动报告实际位移，上传和滚动都能定位", async () => {
	const { run, sent } = harness({ reply: () => ({ deltaX: 0, deltaY: 34 }) });
	const result = await run("chrome_act", {
		action: "scroll",
		ref: "e3",
		dy: 200,
	});
	expect(sent[0]?.params.ref).toBe("e3");
	expect(textOf(result)).toBe("ok: scroll dy=34");
	await run("chrome_act", {
		action: "upload",
		selector: "#photo",
		paths: ["/tmp/a"],
	});
	expect(sent[1]?.params.selector).toBe("#photo");
});

it.each([false, true])(
	"batch 在步骤边界截断，不切坏 eval JSON，失败=%s",
	async (fail) => {
		const { run } = harness({
			reply: (action) => {
				if (action === "page.click") throw new Error("page_error: gone");
				return { value: { data: "a".repeat(3500) } };
			},
		});
		const steps: Record<string, unknown>[] = Array.from({ length: 12 }, () => ({
			action: "eval",
			js: "data",
		}));
		if (fail) steps.push({ action: "click", ref: "e1" });
		const result = await run("chrome_act", { action: "batch", steps });
		const text = textOf(result);
		expect(text.length).toBeLessThanOrEqual(32_000);
		expect(text).toContain("step results omitted");
		expect(text).toContain(fail ? "step 13 of 13 failed" : "ok: batch");
		const values = text.split("ok: eval\n").slice(1);
		expect(values.length).toBeGreaterThan(0);
		for (const value of values)
			expect(JSON.parse(value.split("\n[truncated:")[0] ?? "")).toHaveProperty(
				"data",
			);
	},
);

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

	expect(JSON.parse(textOf(result).split("\n").at(-1) ?? "")).toMatch(/^x+…$/);
	expect(result.details).toMatchObject({
		ok: true,
		action: "eval",
		truncated: true,
	});
});

it("eval 用满字符预算并附带快照时不切坏 JSON", async () => {
	const { run } = harness({
		config: { ...CONFIG, output: { ...CONFIG.output, evalChars: 32_000 } },
		reply: (action) =>
			action === "page.evaluate"
				? { value: "x".repeat(40_000) }
				: { mode: "text", text: "snapshot".repeat(500) },
	});
	const result = await run("chrome_act", {
		action: "eval",
		js: "big()",
		see: "text",
	});
	const [value] = textOf(result).split("\n").slice(1);
	expect(JSON.parse(value ?? "")).toMatch(/^x+…$/);
	expect(textOf(result).length).toBeLessThanOrEqual(32_000);
});

it("短 eval 结果不截断，也不标 truncated", async () => {
	const { run } = harness({ reply: () => ({ value: "ok" }) });

	const result = await run("chrome_act", { action: "eval", js: "1" });

	expect(textOf(result).split("\n").at(-1)).toBe('"ok"');
	expect(result.details?.truncated).toBeUndefined();
});

it("缺定位方式时报 bad_args", async () => {
	const { run, sent } = harness();

	const result = await run("chrome_act", { action: "click" });

	expect(textOf(result).split("\n")[0]).toBe(
		"bad_args: click needs ref, selector, label or x with y",
	);
	expect(sent).toStrictEqual([]);
});

it("缺必填参数时在宿主侧报 bad_args，一条命令都不发", async () => {
	const cases: [Record<string, unknown>, string][] = [
		[
			{ action: "navigate" },
			"bad_args: navigate url must be a non-empty string",
		],
		[{ action: "press" }, "bad_args: press key must be a non-empty string"],
		[{ action: "type" }, "bad_args: type needs text or key"],
		[
			{ action: "type", key: "" },
			"bad_args: type key must be a non-empty string",
		],
		[
			{ action: "fill" },
			"bad_args: fill needs ref, selector, label or x with y",
		],
		[{ action: "fill", ref: "e1" }, "bad_args: fill value must be a string"],
		[{ action: "upload" }, "bad_args: upload needs a non-empty paths array"],
		[
			{ action: "upload", paths: [""] },
			"bad_args: upload path 1 must be a non-empty string",
		],
		[{ action: "eval" }, "bad_args: eval js must be a non-empty string"],
		[
			{ action: "wait" },
			"bad_args: wait kind must be one of selector, expression, text, got undefined",
		],
		[
			{ action: "wait", kind: "selector" },
			"bad_args: wait value must be a non-empty string",
		],
		[
			{ action: "wait", kind: "selector", value: "#a", timeout: 0 },
			"bad_args: wait timeout must be a positive integer, got 0",
		],
		[
			{ action: "click" },
			"bad_args: click needs ref, selector, label or x with y",
		],
		[
			{ action: "drag", from: { ref: "e1" } },
			"bad_args: drag to needs ref, selector, label or x with y",
		],
	];

	for (const [params, expected] of cases) {
		const label = JSON.stringify(params);
		const { run, sent } = harness();
		const result = await run("chrome_act", params);
		expect(textOf(result).split("\n")[0], label).toBe(expected);
		expect(result.details?.error, label).toMatchObject({ class: "bad_args" });
		expect(sent, label).toStrictEqual([]);
	}
});

it.each([
	[{ action: "click", ref: "e1", kind: "text" }, "click does not take kind"],
	[{ action: "click", ref: "e1", text: "Save" }, "click does not take text"],
	[
		{ action: "scroll", dy: 3, timeout: 20_000 },
		"scroll does not take timeout",
	],
])("拒绝其他动作的参数 %j，且不发命令", async (params, message) => {
	const { run, sent } = harness();

	const result = await run("chrome_act", { ...params, tab: "8" });

	expect(textOf(result).split("\n")[0]).toBe(`bad_args: ${message}`);
	expect(sent).toStrictEqual([]);
});

it.each([
	{ action: "navigate" },
	{ action: "click" },
	{ action: "click", ref: "e1", selector: "#q" },
	{ action: "hover", x: 0 },
	{ action: "type", ref: "e9" },
	{ action: "type", text: "xqc", press: "Enter" },
	{ action: "type", text: "xqc", ref: "e1", x: 1 },
	{ action: "press", key: "Enter", y: 1 },
	{ action: "press", text: "Enter" },
	{ action: "fill", value: "xqc" },
	{ action: "fill", ref: "e1", fields: [{ ref: "e2", value: "x" }] },
	{ action: "fill", fields: [{ ref: "e1", selector: "#q", value: "x" }] },
	{ action: "drag", from: {}, to: { ref: "e1" } },
	{ action: "wait", kind: "text" },
	{ action: "scroll", ref: "e1", selector: "body" },
	{ action: "upload", paths: ["/tmp/a"], selector: "#file", ref: "e1" },
	{ action: "scroll", x: 2, y: 2 },
	{ action: "drag", from: { ref: "e1", y: 1 }, to: { selector: "#q" } },
])("单步与 batch 都拒绝动作参数混用或缺失 %j", async (step) => {
	for (const params of [step, { action: "batch", steps: [step] }]) {
		const label = JSON.stringify(params);
		const { run, sent } = harness();

		const result = await run("chrome_act", params);

		expect(result.isError, label).toBe(true);
		expect(result.details?.error, label).toMatchObject({ class: "bad_args" });
		expect(sent, label).toStrictEqual([]);
	}
});

it("搜索只发一次 page.type，定位和回车都交给同一条命令", async () => {
	const { run, sent } = harness();
	await run("chrome_act", {
		action: "type",
		ref: "e9",
		text: "xqc",
		replace: true,
		key: "Enter",
	});
	expect(sent).toMatchObject([
		{
			action: "page.type",
			params: { ref: "e9", text: "xqc", replace: true, key: "Enter" },
		},
	]);
	expect(nth(sent, 0).params).not.toHaveProperty("press");
});

it("单字段填充发一条 fields，按键支持定位", async () => {
	const { run, sent } = harness();
	await run("chrome_act", {
		action: "batch",
		steps: [
			{ action: "fill", ref: "e9", value: "xqc" },
			{ action: "press", selector: "#q", key: "Enter" },
		],
	});
	expect(sent).toMatchObject([
		{ action: "page.fill", params: { fields: [{ ref: "e9", value: "xqc" }] } },
		{ action: "page.key", params: { selector: "#q", key: "Enter" } },
	]);
});

it.each([
	{ action: "fill", fields: [{ ref: "e2", value: "x" }], ref: "e1" },
	{ action: "fill", fields: [{ ref: "e2", value: "x" }], value: "x" },
	{ action: "press", ref: "e1", x: 0, key: "Enter" },
	{ action: "type", selector: "#q", ref: "e1", text: "x" },
	{ action: "type", press: "Enter" },
])("输入参数有冲突时整批不发命令 %j", async (step) => {
	const { run, sent } = harness();
	const result = await run("chrome_act", {
		action: "batch",
		steps: [{ action: "click", ref: "e1" }, step],
	});
	expect(result.details?.error).toMatchObject({ class: "bad_args" });
	expect(textOf(result)).toContain("step 2 of 2");
	if ("press" in step) expect(textOf(result)).toContain("key");
	expect(sent).toStrictEqual([]);
});

it("参数不对时连标签解析都不发", async () => {
	const { run, sent } = harness();

	const result = await run("chrome_act", { action: "navigate", tab: "8" });

	expect(textOf(result).split("\n")[0]).toBe(
		"bad_args: navigate url must be a non-empty string",
	);
	expect(sent).toStrictEqual([]);
});

it("合法但少见的参数不误判：type 只给 key、drag 用 selector 和坐标", async () => {
	const typed = harness();
	await typed.run("chrome_act", { action: "type", key: "Enter" });
	expect(nth(typed.sent, 0).action).toBe("page.type");
	expect(nth(typed.sent, 0).params).toMatchObject({ text: "", key: "Enter" });

	const dragged = harness();
	const result = await dragged.run("chrome_act", {
		action: "drag",
		from: { selector: "#a" },
		to: { x: 1, y: 2 },
	});
	expect(textOf(result).split("\n")[0]).toBe("ok: drag selector=#a -> x=1 y=2");
	expect(nth(dragged.sent, 0).params).toMatchObject({
		from: { selector: "#a" },
		to: { x: 1, y: 2 },
	});
});

it("AC2: batch 某步缺参数时整批不发命令，并指出第几步", async () => {
	const { run, sent } = harness();

	const result = await run("chrome_act", {
		action: "batch",
		steps: [
			{ action: "click", ref: "e1" },
			{ action: "navigate" },
			{ action: "click", ref: "e3" },
		],
	});

	expect(textOf(result).split("\n")[0]).toBe(
		"bad_args: step 2 of 3: navigate url must be a non-empty string",
	);
	expect(result.details?.error).toMatchObject({ class: "bad_args" });
	expect(sent).toStrictEqual([]);
});

it("batch 没有步骤时报 bad_args", async () => {
	const { run, sent } = harness();

	const result = await run("chrome_act", { action: "batch", steps: [] });

	expect(textOf(result).split("\n")[0]).toBe(
		"bad_args: batch needs a non-empty steps array",
	);
	expect(sent).toStrictEqual([]);
});

it("子步骤的 tab 与数字参数类型错误时，执行器不发命令", async () => {
	const badTab = harness();
	const tabResult = await badTab.run("chrome_act", {
		action: "batch",
		steps: [{ action: "click", ref: "e1", tab: 8 }],
	});
	expect(textOf(tabResult).split("\n")[0]).toBe(
		"bad_args: step 1 of 1: tab must be a string",
	);
	expect(badTab.sent).toStrictEqual([]);

	const badNumber = harness();
	const numberResult = await badNumber.run("chrome_act", {
		action: "batch",
		steps: [{ action: "scroll", dy: "300" }],
	});
	expect(textOf(numberResult).split("\n")[0]).toBe(
		"bad_args: step 1 of 1: scroll dy must be a number",
	);
	expect(badNumber.sent).toStrictEqual([]);
});

it("省略 see 时不取快照", async () => {
	const { run, sent } = harness();

	await run("chrome_act", { action: "click", ref: "e1" });

	expect(sent.map((item) => item.action)).toStrictEqual(["page.click"]);
});

it("optional 只属于步骤，batch 根对象不接受多余字段", async () => {
	for (const params of [
		{ action: "scroll", dy: 5, optional: true },
		{ action: "batch" },
		{ action: "batch", key: "Enter", steps: [{ action: "scroll", dy: 5 }] },
	]) {
		const label = JSON.stringify(params);
		const { run, sent } = harness();

		const result = await run("chrome_act", params);

		expect(result.isError, label).toBe(true);
		expect(result.details?.error, label).toMatchObject({ class: "bad_args" });
		expect(sent, label).toStrictEqual([]);
	}
});

it("AC4: batch 的步骤不能再是 batch", async () => {
	const { run, sent } = harness();

	const result = await run("chrome_act", {
		action: "batch",
		steps: [
			{ action: "click", ref: "e1" },
			{ action: "batch", steps: [] },
		],
	});

	expect(textOf(result).split("\n")[0]).toBe(
		"bad_args: step 2 of 2 cannot be a batch step",
	);
	expect(result.details?.error).toMatchObject({ class: "bad_args" });
	expect(sent).toStrictEqual([]);
});

it("steps 的 action 不放 batch", () => {
	const parameters = TOOL_SPECS.chrome_act.parameters as unknown as {
		$defs: {
			validatedStep: { properties: { action: { enum: string[] } } };
		};
	};
	const actions = parameters.$defs.validatedStep.properties.action.enum;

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
			{ action: "click", ref: "e1", tab: "  " },
			{ action: "click", ref: "e2", tab: "9" },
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
		steps: [{ action: "click", ref: "e1" }],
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
		steps: [{ action: "click", ref: "e1" }],
	});

	expect(sent.map((item) => item.action)).toStrictEqual([
		"page.click",
		"page.snapshot",
	]);
	expect(nth(sent, 1).params.mode).toBe("text");
	expect(textOf(result)).toContain("body");
	expect(result.details?.snapshot).toStrictEqual({ mode: "text" });
});

it.each(["step", "batch"])(
	"batch 的 %s 快照只用同一个截止时刻前的剩余预算",
	async (where) => {
		const clock = { now: 0 };
		vi.spyOn(Date, "now").mockImplementation(() => clock.now);
		const { run, sent } = harness({
			reply: (action) => {
				if (action === "tab.list") {
					clock.now += 10_000;
					return { tabs: [{ id: 7 }] };
				}
				if (action === "page.click") clock.now += 9_000;
				return {};
			},
		});

		await run("chrome_act", {
			action: "batch",
			tab: "7",
			...(where === "batch" ? { see: "refs" } : {}),
			steps: [
				{
					action: "click",
					ref: "e1",
					...(where === "step" ? { see: "refs" } : {}),
				},
			],
		});

		expect(
			sent.map(({ action, timeoutMs }) => [action, timeoutMs]),
		).toStrictEqual([
			["tab.list", 30_000],
			["page.click", 20_000],
			["tab.list", 11_000],
			["page.snapshot", 1_000],
		]);
	},
);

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
			{ action: "click", ref: "e1" },
			{ action: "navigate", url: "https://a" },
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
			{ action: "click", ref: "e1" },
			{
				action: "wait",
				kind: "selector",
				value: "#done",
				timeout: 15_000,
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

it("batch 到期时撤回仍在排队的步骤，即使步骤可选也报 timeout", async () => {
	vi.useFakeTimers();
	try {
		let queued: AbortSignal | undefined;
		const { run } = harness({
			reply: (_action, _params, signal) => {
				queued = signal;
				return new Promise((_resolve, reject) =>
					signal?.addEventListener("abort", () => reject(new Error("aborted"))),
				);
			},
		});
		const pending = run("chrome_act", {
			action: "batch",
			steps: [{ action: "click", ref: "e1", optional: true }],
		});
		await vi.advanceTimersByTimeAsync(30_000);
		expect(queued?.aborted).toBe(true);
		expect((await pending).details?.error).toMatchObject({ class: "timeout" });
	} finally {
		vi.useRealTimers();
	}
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
			{ action: "click", ref: "e1" },
			{ action: "click", ref: "e2" },
		],
	});

	expect(textOf(result).split("\n")[0]).toBe(
		"timeout: batch ran out of its budget at step 2 of 2",
	);
	expect(result.details?.error).toMatchObject({ class: "timeout" });
	expect(sent.map((item) => item.action)).toStrictEqual(["page.click"]);
});
