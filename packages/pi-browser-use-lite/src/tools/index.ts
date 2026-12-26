/** 工具面入口。扩展负责授权与会话生命周期，执行状态由工具自己维护。 */
import { type TSchema, Type } from "typebox";
import {
	type GuidanceFields,
	TOOL_IDS,
	type ToolId,
	type ToolSettings,
} from "../config/index.ts";
import { browserTool } from "./browser/compact.ts";
import { createRefs } from "./browser/refs.ts";
import { type Outcome, runBrowser, type Session } from "./browser/run.ts";

export {
	createExecutors,
	type Executors,
	type SessionTarget,
} from "./exec/index.ts";
export { errorResult } from "./result.ts";

import {
	ACT_PARAMETERS,
	observeSchema,
	SEE_PARAMETERS,
	tabParam,
} from "./schema.ts";

export {
	ACT_ACTIONS,
	ACT_STEP_ACTIONS,
	SEE_MODES,
	WAIT_KINDS,
} from "./schema.ts";

/** `chrome_tab` 的 action 取值。 */
export const TAB_ACTIONS = ["list", "new", "switch", "close"] as const;

export interface ToolSpec {
	label: string;
	description: string;
	parameters: TSchema;
	promptGuidelines: string[];
}

/** 短引用在扩展实例内不复用；切换会话只清除待核实的动作。 */
export function createBrowser(
	deps: Pick<Session, "bridge" | "config" | "target">,
) {
	const refs = createRefs();
	let outcome: Outcome = {};
	return {
		definition: browserTool(deps.config.tools),
		startSession() {
			// 旧会话迟到的观察结果不能解除新会话的保护。
			outcome = {};
		},
		execute(params: unknown, sessionKey: string, signal: AbortSignal) {
			return runBrowser({ ...deps, refs, outcome, sessionKey, signal }, params);
		},
	};
}

/** 兼容工具的定义和配置按同一组 id 校验，注册顺序由配置契约决定。 */
export const TOOL_SPECS = {
	chrome_act: {
		label: "Chrome act",
		description: "Act in the user's browser.",
		parameters: ACT_PARAMETERS,
		promptGuidelines: [
			"Prefer batch for multi-step work. Opening a new tab switches the target; omit tab to follow it.",
			"Use see after navigate or when the page changed; act results already show their diff. optional steps skip known failures; check state before retrying.",
			"Prefer ref. label matches an accessible name or visible text; ambiguous labels return candidates instead of clicking.",
			"Use eval only when needed and return only the fields you need.",
		],
	},
	chrome_see: {
		label: "Chrome see",
		description: "Read page refs, text, query matches or logs.",
		parameters: SEE_PARAMETERS,
		promptGuidelines: [
			"Use query first; it is case-insensitive substring, an array matches any keyword, and regex is not parsed. Use text with offset/limit to page long content.",
			"Skip see when a tab result or action snapshot already showed the content.",
		],
	},
	chrome_tab: {
		label: "Chrome tab",
		description: "Open, list, switch or close session tabs.",
		parameters: Type.Object(
			{
				action: Type.Enum(TAB_ACTIONS, {
					description: "new waits for load; switch sets target.",
				}),
				tab: Type.Optional(
					Type.String({
						description: "Switch/close: required ID or URL/title substring.",
					}),
				),
				url: Type.Optional(
					Type.String({
						description: "HTTP(S). Omit for blank.",
					}),
				),
				see: Type.Optional({ $ref: "#/$defs/see" } as TSchema),
			},
			{ $defs: { see: observeSchema() } },
		),
		promptGuidelines: [
			"list shows the session target. new/switch return the loaded tab and accept see. Switch or close only tabs the user named.",
		],
	},
	chrome_vision: {
		label: "Chrome vision",
		description: "Save a screenshot; returns its path.",
		parameters: Type.Object({
			full: Type.Optional(
				Type.Boolean({
					description: "Full page; default viewport.",
				}),
			),
			tab: tabParam(),
		}),
		promptGuidelines: ["Read the saved image file."],
	},
	chrome_cdp: {
		label: "Chrome CDP",
		description: "Send CDP commands. Long results are truncated.",
		parameters: Type.Object({
			method: Type.String(),
			params: Type.Optional(Type.Unknown()),
			tab: tabParam(),
		}),
		promptGuidelines: ["Prefer high-level tools."],
	},
} satisfies Record<ToolId, ToolSpec>;

/** 一个注册用的工具定义，不含执行器。`id` 用来找执行器，不受改名影响。 */
export interface SurfaceTool {
	id: string;
	name: string;
	label: string;
	description: string;
	promptSnippet?: string;
	promptGuidelines: string[];
	parameters: TSchema;
}

/**
 * 按 `tools.*` 的开关与名字、`guidance.*` 的文案覆盖，裁剪出最终工具面。
 * 关掉的工具不出现；覆盖逐字段生效，未覆盖的字段保留默认文案。
 */
export function buildSurface(
	settings: Record<string, ToolSettings>,
	guidance: Record<string, GuidanceFields | undefined>,
): SurfaceTool[] {
	const surface: SurfaceTool[] = [];
	for (const id of TOOL_IDS) {
		const spec = TOOL_SPECS[id];
		const setting = settings[id];
		if (setting === undefined) {
			throw new Error(
				`no tool settings for "${id}"; the id lists in config/ and tools/ have diverged`,
			);
		}
		if (!setting.enabled) continue;
		const override = guidance[id] ?? {};
		const rules = override.promptGuidelines ?? spec.promptGuidelines;
		const tool: SurfaceTool = {
			id,
			name: setting.name,
			label: spec.label,
			description: override.description ?? spec.description,
			// pi 平铺规则时不加工具前缀，所以名字在这里拼一次；改名后规则跟着改名。
			promptGuidelines: rules.map((line) => `${setting.name}: ${line}`),
			parameters: spec.parameters,
		};
		const snippet = override.promptSnippet;
		if (snippet !== undefined && snippet !== "") tool.promptSnippet = snippet;
		surface.push(tool);
	}
	return surface;
}
