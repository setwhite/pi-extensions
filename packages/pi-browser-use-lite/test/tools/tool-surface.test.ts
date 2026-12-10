import { Value } from "typebox/value";
import { expect, it } from "vitest";
import { TOOL_IDS } from "../../src/config/index.ts";
import { buildSurface, TOOL_SPECS } from "../../src/tools/index.ts";

const SURFACE_BUDGET = 12_000;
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

it.each([
	["kind", "Wait only."],
	["timeout_ms", "Wait only."],
	["text", "Type only."],
])("chrome_act 在 schema 说明 %s 属于哪个动作", (field, note) => {
	expect(propertiesOf("chrome_act")[field]?.description).toContain(note);
});

it("等待超时的声明写明范围、单位和默认值", () => {
	const { description = "" } = propertiesOf("chrome_act").timeout_ms ?? {};
	expect(description).toContain("positive integer");
	expect(description).toContain("milliseconds");
	expect(description).toContain("15000");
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
	{ logs: "console", clear: true },
	{ request_id: "r1" },
	{ logs: "network", request_id: "r1" },
])("chrome_see 的 schema 接受 %j", (params) => {
	expect(Value.Check(TOOL_SPECS.chrome_see.parameters, params)).toBe(true);
});

it.each([
	{ query: "Settings", logs: "console" },
	{ mode: "text", request_id: "r1" },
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
