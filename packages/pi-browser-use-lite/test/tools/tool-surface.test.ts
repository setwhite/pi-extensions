import { Value } from "typebox/value";
import { expect, it } from "vitest";
import { TOOL_IDS } from "../../src/config/index.ts";
import { buildSurface, TOOL_SPECS } from "../../src/tools/index.ts";

const SURFACE_BUDGET = 9_500;
const RULES_BUDGET = 1_000;

/** 默认配置下的工具开关：全开、名字等于原名。 */
function defaultSettings(): Record<string, { enabled: boolean; name: string }> {
	return Object.fromEntries(
		TOOL_IDS.map((id) => [id, { enabled: true, name: id }]),
	);
}

const surface = buildSurface(defaultSettings(), {});

interface ParamSchema {
	enum?: readonly string[];
	description?: string;
	properties?: Record<string, ParamSchema>;
	items?: ParamSchema;
}

function propertiesOf(name: string): Record<string, ParamSchema> {
	const tool = surface.find((item) => item.name === name);
	if (tool === undefined) throw new Error(`no tool named ${name}`);
	const parameters = tool.parameters as {
		properties?: Record<string, ParamSchema>;
	};
	return parameters.properties ?? {};
}

/** 递归累加 schema 里所有 description 的长度。 */
function descriptionChars(schema: unknown): number {
	if (typeof schema !== "object" || schema === null) return 0;
	const node = schema as Record<string, unknown>;
	let total =
		typeof node.description === "string" ? node.description.length : 0;
	for (const value of Object.values(node)) {
		if (typeof value === "object" && value !== null)
			total += descriptionChars(value);
	}
	return total;
}

it("AC2: 规则总长不超过预算", () => {
	const rules = surface.flatMap((tool) => tool.promptGuidelines);
	expect(rules.length).toBeLessThanOrEqual(10);
	expect(rules.join("\n").length).toBeLessThanOrEqual(RULES_BUDGET);
});

it("AC2: 默认配置下恰好 5 个工具，顺序与工具 id 一致", () => {
	expect(surface.map((tool) => tool.name)).toStrictEqual([...TOOL_IDS]);
	expect(Object.keys(TOOL_SPECS)).toStrictEqual([...TOOL_IDS]);
});

it("AC3: 默认工具面在序列化上限内", () => {
	expect(JSON.stringify(surface).length).toBeLessThanOrEqual(SURFACE_BUDGET);
});

it("AC4: 各工具的参数与枚举按 SPEC-0001 冻结", () => {
	const act = propertiesOf("chrome_act");
	const actAction = act.action;
	if (actAction === undefined) throw new Error("chrome_act has no action");
	expect(actAction.enum).toStrictEqual([
		"navigate",
		"click",
		"type",
		"fill",
		"press",
		"hover",
		"drag",
		"scroll",
		"upload",
		"eval",
		"wait",
		"batch",
	]);
	expect(actAction.enum).not.toContain("tap");
	expect(act.see).toBeDefined();
	const seeMode = propertiesOf("chrome_see").mode;
	if (seeMode === undefined) throw new Error("chrome_see has no mode");
	expect(seeMode.enum).toStrictEqual(["refs", "text", "changes", "full"]);
	expect(propertiesOf("chrome_see").selector).toBeDefined();
	const tabAction = propertiesOf("chrome_tab").action;
	if (tabAction === undefined) throw new Error("chrome_tab has no action");
	expect(tabAction.enum).toStrictEqual(["list", "new", "switch", "close"]);
	expect(Object.keys(propertiesOf("chrome_vision"))).toStrictEqual([
		"full_page",
		"tab",
	]);
	expect(Object.keys(propertiesOf("chrome_cdp"))).toStrictEqual([
		"method",
		"params",
		"tab",
	]);
});

it("chrome_act 向 codemode 展示定位、焦点与输入后按键的规则", () => {
	const act = propertiesOf("chrome_act");
	expect(act.action?.description).toContain("click");
	expect(act.action?.description).toContain("wait needs kind and value");
	expect(act.key?.description).toContain("after");
	expect(act.press).toBeUndefined();
});

it.each([
	{ action: "click", ref: "e9" },
	{ action: "hover", x: 0, y: 0 },
	{ action: "type", text: "xqc" },
	{ action: "type", ref: "e9", text: "xqc", key: "Enter" },
	{ action: "press", selector: "#q", key: "Enter" },
	{ action: "press", key: " " },
	{ action: "fill", ref: "e9", value: "" },
	{ action: "fill", fields: [{ selector: "#q", value: "xqc" }] },
	{ action: "drag", from: { ref: "e1" }, to: { x: 10, y: 20 } },
	{ action: "wait", kind: "text", value: " " },
	{ action: "navigate", url: "https://example.org" },
	{ action: "scroll", dy: 120 },
	{ action: "upload", paths: ["/tmp/a"] },
	{ action: "eval", js: "1", timeout_ms: 50 },
	{ action: "scroll", ref: "e1", dy: 300 },
	{ action: "upload", paths: ["/tmp/a"], selector: "#file" },
])("单步与 batch 接受相同动作 %j", (step) => {
	const { parameters } = TOOL_SPECS.chrome_act;
	expect(Value.Check(parameters, step)).toBe(true);
	expect(
		Value.Check(parameters, {
			action: "batch",
			steps: [{ ...step, optional: true, tab: "8", see: "changes" }],
		}),
	).toBe(true);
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
	{ action: "eval", js: "1", timeout_ms: 0 },
	{ action: "scroll", ref: "e1", selector: "body" },
	{ action: "upload", paths: ["/tmp/a"], selector: "#file", ref: "e1" },
	{ action: "scroll", x: 2, y: 2 },
	{ action: "drag", from: { ref: "e1", y: 1 }, to: { selector: "#q" } },
	{ action: "upload", paths: [] },
])("单步与 batch 都拒绝动作参数混用或缺失 %j", (step) => {
	const { parameters } = TOOL_SPECS.chrome_act;
	expect(Value.Check(parameters, step)).toBe(false);
	expect(Value.Check(parameters, { action: "batch", steps: [step] })).toBe(
		false,
	);
});

it("batch 不能嵌套，optional 只属于步骤", () => {
	const { parameters } = TOOL_SPECS.chrome_act;
	const step = { action: "scroll", dy: 5 };
	const batch = { action: "batch", steps: [step] };
	for (const invalid of [
		{ ...step, optional: true },
		{ ...batch, key: "Enter" },
		{ ...batch, steps: [batch] },
		{ action: "batch" },
	])
		expect(Value.Check(parameters, invalid)).toBe(false);
});

it("等待超时的声明写明条件等待和默认值", () => {
	const { description = "" } = propertiesOf("chrome_act").timeout_ms ?? {};
	expect(description).toContain("condition");
	expect(description).toContain("15000");
	expect(description).toContain("Not a sleep");
});

it("不需要快照时可以省略 see，不接受 none", () => {
	const params = { action: "eval", js: "1" };
	const { parameters } = TOOL_SPECS.chrome_act;
	expect(Value.Check(parameters, params)).toBe(true);
	expect(Value.Check(parameters, { ...params, see: "none" })).toBe(false);
});

it("批量步骤只需要该动作的参数", () => {
	expect(
		Value.Check(TOOL_SPECS.chrome_act.parameters, {
			action: "batch",
			steps: [{ action: "click", ref: "e1" }],
		}),
	).toBe(true);
});

it("batch 步骤声明与校验共用完整字段定义", () => {
	const parameters = TOOL_SPECS.chrome_act.parameters as unknown as {
		properties: { steps: { items: unknown } };
		$defs: {
			validatedStep: {
				additionalProperties?: boolean;
				properties?: Record<string, unknown>;
			};
		};
	};
	expect(parameters.properties.steps.items).toStrictEqual({
		$ref: "#/$defs/validatedStep",
	});
	expect(parameters.$defs.validatedStep.additionalProperties).toBe(false);
	expect(parameters.$defs.validatedStep.properties).toHaveProperty("kind");
	expect(parameters.$defs.validatedStep.properties).toHaveProperty(
		"timeout_ms",
	);
});

it("批量步骤不接受旧 args 包装", () => {
	expect(
		Value.Check(TOOL_SPECS.chrome_act.parameters, {
			action: "batch",
			steps: [{ action: "scroll", args: "not an object" }],
		}),
	).toBe(false);
});

it("chrome_see 把参数作为顶层对象字段交给 codemode", () => {
	const { parameters } = TOOL_SPECS.chrome_see;
	expect(parameters).not.toHaveProperty("oneOf");
	expect(parameters).not.toHaveProperty("anyOf");
	expect(Object.keys(propertiesOf("chrome_see"))).toEqual(
		expect.arrayContaining(["query", "logs", "request_id"]),
	);
});

it.each([
	{ query: "Settings" },
	{ mode: "text", query: "row", offset: 0, limit: 5 },
	{ logs: "network", since: "action" },
	{ logs: "network", query: "api", clear: true },
	{ logs: "console", clear: true },
	{ request_id: "r1" },
	{ logs: "network", request_id: "r1" },
])("chrome_see 的 schema 接受 %j", (params) => {
	expect(Value.Check(TOOL_SPECS.chrome_see.parameters, params)).toBe(true);
});

it.each([
	{ query: "Settings", logs: "console" },
	{ logs: "console", since: "action" },
	{ logs: "network", request_id: "r", since: "action" },
	{ mode: "text", limit: 0 },
	{ mode: "text", request_id: "r1" },
	{ query: "api", logs: "network", request_id: "r1" },
	{ clear: false },
	{ logs: "network", request_id: "r1", clear: true },
	{ logs: "console", request_id: "r1" },
])("chrome_see 的 schema 拒绝混用字段 %j", (params) => {
	expect(Value.Check(TOOL_SPECS.chrome_see.parameters, params)).toBe(false);
});

it("默认工具面不带 promptSnippet，只有配置覆盖才写", () => {
	for (const tool of surface) expect(tool.promptSnippet).toBeUndefined();
});

it("AC10: 每个工具的默认规则都以自己的名字开头", () => {
	for (const tool of surface) {
		expect(tool.promptGuidelines.length).toBeGreaterThan(0);
		for (const rule of tool.promptGuidelines) {
			expect(rule.startsWith(`${tool.name}: `)).toBe(true);
		}
	}
});

it("tools 与 config 的 id 列表分叉时抛错，不静默少一个工具", () => {
	const settings = defaultSettings();
	delete settings.chrome_cdp;
	expect(() => buildSurface(settings, {})).toThrow(/chrome_cdp/);
});

it("AC13: 工具描述合计不超过 4,000 字符，参数描述合计不超过 5,500 字符", () => {
	const toolChars = surface.reduce(
		(sum, tool) => sum + tool.description.length,
		0,
	);
	const paramChars = surface.reduce(
		(sum, tool) => sum + descriptionChars(tool.parameters),
		0,
	);
	expect(toolChars).toBeLessThanOrEqual(4_000);
	expect(paramChars).toBeLessThanOrEqual(5_500);
});
