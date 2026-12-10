import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { formatTasks, type Task, validateTasks } from "../plan/index.ts";
import { buildParameters } from "./schema.ts";

const TOOL_NAME_PLACEHOLDER = "tool-name";

const CLEAR_HINT_MARK = "`tasks: []`";

type ToolDeps = {
	config: Config;
	toolName: string;
	getTasks: () => Task[];
	commit: (next: Task[], ctx?: ExtensionContext) => void;
};

export function registerTodoTool(pi: ExtensionAPI, deps: ToolDeps): void {
	const { config, toolName, getTasks, commit } = deps;

	pi.registerTool({
		name: toolName,
		label: "Todo",
		description: config.guidance.description,
		promptSnippet: config.guidance.promptSnippet || undefined,
		promptGuidelines: config.guidance.promptGuidelines
			.filter(
				(guideline) =>
					config.lifecycle.onFinish === "model" ||
					!guideline.includes(CLEAR_HINT_MARK),
			)
			.map((guideline) =>
				guideline.replaceAll(TOOL_NAME_PLACEHOLDER, toolName),
			),
		parameters: buildParameters(config.plan),
		executionMode: "sequential",
		execute: async (_toolCallId, params, _signal, _onUpdate, ctx) => {
			// 校验失败照原样抛给 pi，不动任何状态
			const next = validateTasks(params, {
				toolName,
				maxTasks: config.plan.maxTasks,
				maxContentChars: config.plan.maxSubjectChars,
				requireSingleInProgress: config.plan.requireSingleInProgress,
			});
			commit(next, ctx);
			return {
				content: [{ type: "text", text: formatTasks(getTasks()) }],
				details: undefined,
			};
		},
	});
}
