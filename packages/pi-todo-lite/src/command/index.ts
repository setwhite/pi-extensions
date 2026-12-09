import { readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { type Task, validateTasks } from "../plan/index.ts";
import {
	parseChecklist,
	renderList,
	toMarkdown,
	type WidgetConfig,
} from "../view/index.ts";
import { createCompleter } from "./complete.ts";
import { writeExportFile } from "./file.ts";
import { stripQuotes } from "./text.ts";

export { compareByName } from "./text.ts";

const COMMAND_NAME = "todos";

const USAGE = `Usage: /${COMMAND_NAME} [clear | export | import <file>]`;

const SUBCOMMANDS = [
	{ name: "clear", description: "Clear the list" },
	{ name: "export", description: "Export the list to a Markdown file" },
	{ name: "import", description: "Import a Markdown checklist" },
] as const;

type Notify = (
	ctx: ExtensionContext,
	message: string,
	type: "info" | "warning" | "error",
) => void;

type CommandDeps = {
	config: Config;
	toolName: string;
	widgetConfig: WidgetConfig;
	getTasks: () => Task[];
	commit: (next: Task[], ctx?: ExtensionContext) => void;
	cwd: () => string;
	notify: Notify;
};

export function registerTodoCommand(pi: ExtensionAPI, deps: CommandDeps): void {
	const { config, toolName, widgetConfig, getTasks, commit, cwd, notify } =
		deps;
	const subcommands = SUBCOMMANDS.filter(
		(sub) =>
			(sub.name !== "export" || config.commands.export.enabled) &&
			(sub.name !== "import" || config.commands.import.enabled),
	);
	const completeArgument = createCompleter(config, cwd, subcommands);

	if (!config.commands.todos.enabled) return;

	pi.registerCommand(COMMAND_NAME, {
		// pi 不给扩展命令传 argumentHint：子命令只能写在 description 里
		description: "Show or edit the todo list: clear | export | import <file>",
		getArgumentCompletions: completeArgument,
		handler: async (args, ctx) => {
			// 子命令后面剩下的整段原样留着：import 的路径可以有空格
			const parts = /^(\S+)(?:\s+([\s\S]*))?$/.exec(args.trim());
			const sub = parts?.[1];
			const rest = (parts?.[2] ?? "").trim();

			if (sub === undefined) {
				notify(ctx, renderList(getTasks(), widgetConfig), "info");
				return;
			}
			if (sub === "clear") {
				if (rest !== "") {
					notify(ctx, USAGE, "warning");
					return;
				}
				commit([], ctx);
				notify(ctx, "Cleared", "info");
				return;
			}
			if (sub === "export") {
				if (!config.commands.export.enabled) {
					notify(
						ctx,
						"export is disabled (commands.export.enabled = false)",
						"warning",
					);
					return;
				}
				if (rest !== "") {
					notify(ctx, USAGE, "warning");
					return;
				}
				try {
					const tasks = getTasks();
					const path = writeExportFile(
						ctx.cwd,
						config.commands.export.dir,
						config.commands.export.fileNamePattern,
						toMarkdown(tasks),
					);
					notify(
						ctx,
						`Exported ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} to ${path}`,
						"info",
					);
				} catch (error) {
					notify(ctx, (error as Error).message, "error");
				}
				return;
			}
			if (sub === "import") {
				if (!config.commands.import.enabled) {
					notify(
						ctx,
						"import is disabled (commands.import.enabled = false)",
						"warning",
					);
					return;
				}
				const target = stripQuotes(rest);
				if (target === "") {
					notify(ctx, USAGE, "warning");
					return;
				}
				// 只在表是空的时候允许导：导进来的表会顶掉模型手上那张表
				if (getTasks().length > 0) {
					notify(ctx, "Table is not empty. Run /todos clear first.", "warning");
					return;
				}
				const path = isAbsolute(target) ? target : resolve(ctx.cwd, target);
				let text: string;
				try {
					text = readFileSync(path, "utf-8");
				} catch (error) {
					notify(
						ctx,
						`Cannot read ${path}: ${(error as Error).message}`,
						"error",
					);
					return;
				}
				try {
					const next = validateTasks(
						{ tasks: parseChecklist(text) },
						{
							toolName,
							maxTasks: config.plan.maxTasks,
							maxContentChars: config.plan.maxSubjectChars,
						},
					);
					commit(next, ctx);
					notify(
						ctx,
						`Imported ${next.length} ${next.length === 1 ? "task" : "tasks"} from ${path}`,
						"info",
					);
				} catch (error) {
					notify(ctx, (error as Error).message, "error");
				}
				return;
			}
			notify(ctx, USAGE, "warning");
		},
	});
}
