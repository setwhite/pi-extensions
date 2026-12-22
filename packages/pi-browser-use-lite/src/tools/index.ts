/**
 * 工具面：5 个分派器式工具的默认定义，以及按配置裁剪出的最终工具面。
 * 工具名不在此处复制自 config：名字与开关由调用方传入，见 buildSurface。
 * 执行器在 exec/ 里按 id 分派；本模块只拥有对模型可见的文本与参数 schema。
 */

import { type TSchema, Type } from "typebox";
import { ACT_PARAMETERS, SEE_PARAMETERS, tabParam } from "./schema.ts";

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

/**
 * 5 个工具的默认定义。键是工具 id，顺序即注册顺序（SPEC-0001 的表序）。
 * id 在 config 与本文件各写一份是依赖方向的必然：config/ 是叶子，tools/ 不能 import 它。
 */
export const TOOL_SPECS = {
	chrome_act: {
		label: "Chrome act",
		description: "Control the user's browser.",
		parameters: ACT_PARAMETERS,
		promptGuidelines: [
			"Confirm destructive actions.",
			"Use batch for several steps. Set see=refs after navigate; action results already show their diff.",
			"Use eval only if needed; filter its result.",
		],
	},
	chrome_see: {
		label: "Chrome see",
		description: "Read a snapshot or logs.",
		parameters: SEE_PARAMETERS,
		promptGuidelines: [
			"Use query to find controls, text to read, changes to compare snapshots. Skip it when chrome_act's diff already showed the change.",
		],
	},
	chrome_tab: {
		label: "Chrome tab",
		description: "Manage this session's tabs.",
		parameters: Type.Object({
			action: Type.Enum(TAB_ACTIONS, {
				description: "Switch activates tab and sets it as the default target.",
			}),
			tab: Type.Optional(
				Type.String({
					description: "Switch/close: required ID or URL/title substring.",
				}),
			),
			url: Type.Optional(
				Type.String({
					description: "Absolute HTTP(S). Omit for blank.",
				}),
			),
		}),
		promptGuidelines: [
			"Switch or close only tabs the user named. Reuse IDs from list or opened.",
		],
	},
	chrome_vision: {
		label: "Chrome vision",
		description: "Save a screenshot and return its path.",
		parameters: Type.Object({
			full_page: Type.Optional(
				Type.Boolean({
					description: "Default: viewport.",
				}),
			),
			tab: tabParam(),
		}),
		promptGuidelines: ["Read the saved image."],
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
} satisfies Record<string, ToolSpec>;

/** 配置里的工具开关与名字，用来裁剪默认定义。 */
export interface SurfaceSettings {
	enabled: boolean;
	name: string;
}

/**
 * `guidance.<id>` 的覆盖字段。`""` 与 `[]` 表示清空。
 * 规则只写句子：工具名由 `buildSurface` 加，改名后规则跟着改。
 */
export interface GuidanceOverride {
	description?: string;
	promptSnippet?: string;
	promptGuidelines?: string[];
}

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
	settings: Record<string, SurfaceSettings>,
	guidance: Record<string, GuidanceOverride | undefined>,
): SurfaceTool[] {
	const surface: SurfaceTool[] = [];
	for (const [id, spec] of Object.entries(TOOL_SPECS)) {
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
