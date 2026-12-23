import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { formatTasks, type Task } from "../plan/index.ts";
import { buildParameters } from "./schema.ts";

const TOOL_NAME_PLACEHOLDER = "tool-name";

const CLEAR_HINT_MARK = "`tasks: []`";

type ToolDeps = {
	config: Config;
	toolName: string;
	commit: (input: unknown, ctx: ExtensionContext) => Task[];
};

export function registerTodoTool(pi: ExtensionAPI, deps: ToolDeps): void {
	const { config, toolName, commit } = deps;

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
		execute: async (_toolCallId, params, signal, _onUpdate, ctx) => {
			signal?.throwIfAborted();
			const tasks = commit(params, ctx);
			return {
				content: [{ type: "text", text: formatTasks(tasks) }],
				details: undefined,
			};
		},
	});
}
