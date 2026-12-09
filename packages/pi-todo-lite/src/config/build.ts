import {
	ANCHORS,
	COMPLETED_STYLES,
	DEFAULTS,
	ON_FINISH,
	UI_MODES,
} from "./defaults.ts";
import {
	checkKeys,
	describe,
	isRecord,
	readBoolean,
	readEnum,
	readGroup,
	readName,
	readNonNegativeInt,
	readNumber,
	readPositiveInt,
	readShortcut,
	readString,
	readStringArray,
	readWidth,
} from "./reader.ts";
import type { Config } from "./types.ts";

export function buildConfig(input: unknown, errors: string[]): Config {
	if (!isRecord(input)) {
		errors.push(`expected object, got ${describe(input)}`);
		return structuredClone(DEFAULTS);
	}
	checkKeys(
		input,
		"",
		["tools", "plan", "ui", "lifecycle", "commands", "guidance"],
		errors,
	);

	const tools = readGroup(input.tools, "tools", errors);
	checkKeys(tools, "tools", ["todo"], errors);
	const todo = readGroup(tools.todo, "tools.todo", errors);
	checkKeys(todo, "tools.todo", ["name"], errors);

	const plan = readGroup(input.plan, "plan", errors);
	checkKeys(
		plan,
		"plan",
		["maxTasks", "maxSubjectChars", "requireSingleInProgress"],
		errors,
	);

	const ui = readGroup(input.ui, "ui", errors);
	checkKeys(ui, "ui", ["mode", "widget", "overlay", "shortcut"], errors);
	const widget = readGroup(ui.widget, "ui.widget", errors);
	checkKeys(
		widget,
		"ui.widget",
		[
			"enabled",
			"maxLines",
			"showCompleted",
			"header",
			"glyphs",
			"completedStyle",
		],
		errors,
		{ placement: 'ui.mode ("overlay" | "status")' },
	);
	const glyphs = readGroup(widget.glyphs, "ui.widget.glyphs", errors);
	checkKeys(
		glyphs,
		"ui.widget.glyphs",
		["pending", "inProgress", "completed"],
		errors,
	);
	const overlay = readGroup(ui.overlay, "ui.overlay", errors);
	checkKeys(
		overlay,
		"ui.overlay",
		["anchor", "width", "minTerminalWidth", "margin"],
		errors,
	);
	const margin = readGroup(overlay.margin, "ui.overlay.margin", errors);
	checkKeys(
		margin,
		"ui.overlay.margin",
		["top", "right", "bottom", "left"],
		errors,
	);
	const shortcut = readGroup(ui.shortcut, "ui.shortcut", errors);
	checkKeys(shortcut, "ui.shortcut", ["toggle"], errors);

	const lifecycle = readGroup(input.lifecycle, "lifecycle", errors);
	checkKeys(lifecycle, "lifecycle", ["onFinish"], errors);

	const commands = readGroup(input.commands, "commands", errors);
	checkKeys(commands, "commands", ["todos", "export", "import"], errors);
	const todosCommand = readGroup(commands.todos, "commands.todos", errors);
	checkKeys(todosCommand, "commands.todos", ["enabled"], errors);
	const exportCommand = readGroup(commands.export, "commands.export", errors);
	checkKeys(
		exportCommand,
		"commands.export",
		["enabled", "dir", "fileNamePattern"],
		errors,
	);
	const importCommand = readGroup(commands.import, "commands.import", errors);
	checkKeys(importCommand, "commands.import", ["enabled"], errors);

	const guidance = readGroup(input.guidance, "guidance", errors);
	checkKeys(
		guidance,
		"guidance",
		["description", "promptSnippet", "promptGuidelines"],
		errors,
	);

	return {
		tools: {
			todo: {
				name: readName(
					todo,
					"name",
					"tools.todo.name",
					errors,
					DEFAULTS.tools.todo.name,
				),
			},
		},
		plan: {
			maxTasks: readNumber(
				plan,
				"maxTasks",
				"plan.maxTasks",
				errors,
				DEFAULTS.plan.maxTasks,
				1,
				200,
			),
			maxSubjectChars: readNumber(
				plan,
				"maxSubjectChars",
				"plan.maxSubjectChars",
				errors,
				DEFAULTS.plan.maxSubjectChars,
				20,
				400,
			),
			requireSingleInProgress: readBoolean(
				plan,
				"requireSingleInProgress",
				"plan.requireSingleInProgress",
				errors,
				DEFAULTS.plan.requireSingleInProgress,
			),
		},
		ui: {
			mode: readEnum(ui, "mode", "ui.mode", errors, DEFAULTS.ui.mode, UI_MODES),
			widget: {
				enabled: readBoolean(
					widget,
					"enabled",
					"ui.widget.enabled",
					errors,
					DEFAULTS.ui.widget.enabled,
				),
				maxLines: readNumber(
					widget,
					"maxLines",
					"ui.widget.maxLines",
					errors,
					DEFAULTS.ui.widget.maxLines,
					3,
					10,
				),
				showCompleted: readBoolean(
					widget,
					"showCompleted",
					"ui.widget.showCompleted",
					errors,
					DEFAULTS.ui.widget.showCompleted,
				),
				header: readString(
					widget,
					"header",
					"ui.widget.header",
					errors,
					DEFAULTS.ui.widget.header,
				),
				glyphs: {
					pending: readString(
						glyphs,
						"pending",
						"ui.widget.glyphs.pending",
						errors,
						DEFAULTS.ui.widget.glyphs.pending,
					),
					inProgress: readString(
						glyphs,
						"inProgress",
						"ui.widget.glyphs.inProgress",
						errors,
						DEFAULTS.ui.widget.glyphs.inProgress,
					),
					completed: readString(
						glyphs,
						"completed",
						"ui.widget.glyphs.completed",
						errors,
						DEFAULTS.ui.widget.glyphs.completed,
					),
				},
				completedStyle: readEnum(
					widget,
					"completedStyle",
					"ui.widget.completedStyle",
					errors,
					DEFAULTS.ui.widget.completedStyle,
					COMPLETED_STYLES,
				),
			},
			overlay: {
				anchor: readEnum(
					overlay,
					"anchor",
					"ui.overlay.anchor",
					errors,
					DEFAULTS.ui.overlay.anchor,
					ANCHORS,
				),
				width: readWidth(overlay, "width", "ui.overlay.width", errors),
				minTerminalWidth: readPositiveInt(
					overlay,
					"minTerminalWidth",
					"ui.overlay.minTerminalWidth",
					errors,
					DEFAULTS.ui.overlay.minTerminalWidth,
				),
				margin: {
					top: readNonNegativeInt(
						margin,
						"top",
						"ui.overlay.margin.top",
						errors,
						DEFAULTS.ui.overlay.margin.top,
					),
					right: readNonNegativeInt(
						margin,
						"right",
						"ui.overlay.margin.right",
						errors,
						DEFAULTS.ui.overlay.margin.right,
					),
					bottom: readNonNegativeInt(
						margin,
						"bottom",
						"ui.overlay.margin.bottom",
						errors,
						DEFAULTS.ui.overlay.margin.bottom,
					),
					left: readNonNegativeInt(
						margin,
						"left",
						"ui.overlay.margin.left",
						errors,
						DEFAULTS.ui.overlay.margin.left,
					),
				},
			},
			shortcut: {
				toggle: readShortcut(
					shortcut,
					"toggle",
					"ui.shortcut.toggle",
					errors,
					DEFAULTS.ui.shortcut.toggle,
				),
			},
		},
		lifecycle: {
			onFinish: readEnum(
				lifecycle,
				"onFinish",
				"lifecycle.onFinish",
				errors,
				DEFAULTS.lifecycle.onFinish,
				ON_FINISH,
			),
		},
		commands: {
			todos: {
				enabled: readBoolean(
					todosCommand,
					"enabled",
					"commands.todos.enabled",
					errors,
					DEFAULTS.commands.todos.enabled,
				),
			},
			export: {
				enabled: readBoolean(
					exportCommand,
					"enabled",
					"commands.export.enabled",
					errors,
					DEFAULTS.commands.export.enabled,
				),
				dir: readString(
					exportCommand,
					"dir",
					"commands.export.dir",
					errors,
					DEFAULTS.commands.export.dir,
				),
				fileNamePattern: readString(
					exportCommand,
					"fileNamePattern",
					"commands.export.fileNamePattern",
					errors,
					DEFAULTS.commands.export.fileNamePattern,
				),
			},
			import: {
				enabled: readBoolean(
					importCommand,
					"enabled",
					"commands.import.enabled",
					errors,
					DEFAULTS.commands.import.enabled,
				),
			},
		},
		guidance: {
			description: readString(
				guidance,
				"description",
				"guidance.description",
				errors,
				DEFAULTS.guidance.description,
			),
			promptSnippet: readString(
				guidance,
				"promptSnippet",
				"guidance.promptSnippet",
				errors,
				DEFAULTS.guidance.promptSnippet,
			),
			promptGuidelines: readStringArray(
				guidance,
				"promptGuidelines",
				"guidance.promptGuidelines",
				errors,
				DEFAULTS.guidance.promptGuidelines,
			),
		},
	};
}
