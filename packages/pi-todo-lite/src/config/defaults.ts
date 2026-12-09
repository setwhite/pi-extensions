import type { Config } from "./types.ts";

export const DEFAULTS: Config = {
	tools: { todo: { name: "todo" } },
	plan: { maxTasks: 20, maxSubjectChars: 120, requireSingleInProgress: false },
	ui: {
		mode: "overlay",
		widget: {
			enabled: true,
			maxLines: 9,
			showCompleted: true,
			header: "Todo {done}/{total} · {doing} doing",
			glyphs: { pending: "[ ]", inProgress: "[-]", completed: "[x]" },
			completedStyle: "strikethrough",
		},
		overlay: {
			anchor: "top-right",
			width: 36,
			minTerminalWidth: 100,
			margin: { top: 1, right: 2, bottom: 3, left: 1 },
		},
		shortcut: { toggle: "alt+t" },
	},
	lifecycle: { onFinish: "clear" },
	commands: {
		todos: { enabled: true },
		export: { enabled: true, dir: "", fileNamePattern: "todo-{timestamp}.md" },
		import: { enabled: true },
	},
	guidance: {
		description: "Keep a todo list for multi-step work.",
		promptSnippet: "",
		// 拆成三条：index.ts 靠「含 CLEAR_HINT_MARK」过滤，合并成一条就分不了档
		promptGuidelines: [
			"tool-name: Keep content short, one line, imperative.",
			"tool-name: Use for work with 3+ steps.",
			"tool-name: When the whole plan is done, send `tasks: []` to clear.",
		],
	},
};

export const UI_MODES = ["overlay", "status"] as const;
export const ANCHORS = [
	"top-left",
	"top-center",
	"top-right",
	"left-center",
	"center",
	"right-center",
	"bottom-left",
	"bottom-center",
	"bottom-right",
] as const;
export const COMPLETED_STYLES = ["strikethrough", "dim", "plain"] as const;
export const ON_FINISH = ["model", "keep", "clear"] as const;
export const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
