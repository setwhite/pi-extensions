import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type UiMode = "overlay" | "status";

/** 与 pi-tui 的 OverlayAnchor 同值。config.ts 不 import 宿主，两边各写一份。 */
export type OverlayAnchor =
	| "top-left"
	| "top-center"
	| "top-right"
	| "left-center"
	| "center"
	| "right-center"
	| "bottom-left"
	| "bottom-center"
	| "bottom-right";

export type OverlayWidth = number | `${number}%`;

export type OverlayMargin = {
	top: number;
	right: number;
	bottom: number;
	left: number;
};

export type Config = {
	tools: { todo: { name: string } };
	plan: {
		maxTasks: number;
		maxSubjectChars: number;
		requireSingleInProgress: boolean;
	};
	ui: {
		mode: UiMode;
		widget: {
			enabled: boolean;
			maxLines: number;
			showCompleted: boolean;
			header: string;
			glyphs: { pending: string; inProgress: string; completed: string };
			completedStyle: "strikethrough" | "dim" | "plain";
		};
		overlay: {
			anchor: OverlayAnchor;
			width: OverlayWidth;
			minTerminalWidth: number;
			margin: OverlayMargin;
		};
		shortcut: { toggle: string };
	};
	lifecycle: { onFinish: "model" | "keep" | "clear" };
	commands: {
		todos: { enabled: boolean };
		export: { enabled: boolean; dir: string; fileNamePattern: string };
		import: { enabled: boolean };
	};
	guidance: {
		description: string;
		promptSnippet: string;
		promptGuidelines: string[];
	};
};

export type LoadOptions = {
	configPath?: string;
	env?: NodeJS.ProcessEnv;
};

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

const UI_MODES = ["overlay", "status"] as const;
const ANCHORS = [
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
const COMPLETED_STYLES = ["strikethrough", "dim", "plain"] as const;
const ON_FINISH = ["model", "keep", "clear"] as const;
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

/** 与 pi-tui 的 parseKeyId 同一套词法：它先小写，再逐个剥修饰符，剩下的必须是一个认识的键名。 */
const KEY_MODIFIERS = ["shift", "alt", "ctrl", "super"];
const KEY_NAMES: readonly string[] = [
	"escape",
	"esc",
	"enter",
	"return",
	"tab",
	"space",
	"backspace",
	"delete",
	"insert",
	"clear",
	"home",
	"end",
	"pageup",
	"pagedown",
	"up",
	"down",
	"left",
	"right",
];
const FUNCTION_KEY = /^f(?:[1-9]|1[0-2])$/;
const KEY_SYMBOLS = "`-=[]\\;',./!@#$%^&*()_+|~{}:<>?";
const SHORTCUT_OFF = "off";

export function resolveConfigPath(options: LoadOptions = {}): string {
	if (options.configPath !== undefined) return resolve(options.configPath);
	const env = options.env ?? process.env;
	const agentDir = env.PI_CODING_AGENT_DIR
		? resolve(env.PI_CODING_AGENT_DIR)
		: join(homedir(), ".pi", "agent");
	return join(agentDir, "pi-todo", "config.json");
}

export function loadConfig(options: LoadOptions = {}): Config {
	const path = resolveConfigPath(options);
	const source = readConfigFile(path);
	if (source === undefined) return structuredClone(DEFAULTS);

	let parsed: unknown;
	try {
		parsed = JSON.parse(source);
	} catch (error) {
		throw new Error(
			`pi-todo config ${path}: invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
		);
	}

	const errors: string[] = [];
	const config = buildConfig(parsed, errors);
	if (errors.length > 0)
		throw new Error(`pi-todo config ${path}: ${errors.join("\n")}`);
	return config;
}

type Raw = Record<string, unknown>;

function readConfigFile(path: string): string | undefined {
	try {
		return readFileSync(path, "utf-8");
	} catch (error) {
		if (isRecord(error) && error.code === "ENOENT") return undefined;
		throw error;
	}
}

function buildConfig(input: unknown, errors: string[]): Config {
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

function readGroup(value: unknown, path: string, errors: string[]): Raw {
	if (value === undefined) return {};
	if (isRecord(value)) return value;
	errors.push(`${path}: expected object, got ${describe(value)}`);
	return {};
}

function checkKeys(
	raw: Raw,
	path: string,
	known: readonly string[],
	errors: string[],
	moved: Record<string, string> = {},
): void {
	for (const key of Object.keys(raw)) {
		if (known.includes(key)) continue;
		const at = `${path === "" ? "" : `${path}.`}${key}`;
		const replacement = moved[key];
		errors.push(
			replacement === undefined
				? `${at}: unknown key`
				: `${at}: removed; use ${replacement}`,
		);
	}
}

function readNumber(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: number,
	min: number,
	max: number,
): number {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "number" || !Number.isInteger(value)) {
		errors.push(
			`${path}: ${typeof value === "number" ? `expected integer, got ${value}` : `expected number, got ${describe(value)}`}`,
		);
		return fallback;
	}
	return Math.min(max, Math.max(min, value));
}

function readWidth(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
): OverlayWidth {
	const value = raw[key];
	if (value === undefined) return DEFAULTS.ui.overlay.width;
	if (typeof value === "number") {
		if (Number.isInteger(value) && value > 0) return value;
		errors.push(
			`${path}: expected positive integer or percentage, got ${value}`,
		);
		return DEFAULTS.ui.overlay.width;
	}
	if (typeof value === "string") {
		const percent = /^(\d+)%$/.exec(value);
		const size = percent === null ? 0 : Number(percent[1]);
		if (size > 0 && size <= 100) return value as `${number}%`;
		// 超过 100% 不是分寸问题：宿主要么截断要么溢出，与数值越界同一出口
		if (size > 100) {
			errors.push(
				`${path}: expected positive integer or percentage at most "100%", got ${describe(value)}`,
			);
			return DEFAULTS.ui.overlay.width;
		}
	}
	errors.push(
		`${path}: expected positive integer or percentage like "50%", got ${describe(value)}`,
	);
	return DEFAULTS.ui.overlay.width;
}

/** 键名写错时 matchesKey 一律返回 false：快捷键会静默失效，所以按类型错处理。 */
function readShortcut(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: string,
): string {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value === "string" && (value === SHORTCUT_OFF || isKeyId(value)))
		return value;
	errors.push(
		`${path}: expected a key name like "alt+t", or "off", got ${describe(value)}`,
	);
	return fallback;
}

function isKeyId(value: string): boolean {
	let rest = value.toLowerCase();
	const seen: string[] = [];
	for (;;) {
		const modifier = KEY_MODIFIERS.find((name) => rest.startsWith(`${name}+`));
		if (modifier === undefined) break;
		// 重复的修饰符宿主也认不出来
		if (seen.includes(modifier)) return false;
		seen.push(modifier);
		rest = rest.slice(modifier.length + 1);
	}
	if (rest.length === 1)
		return /[a-z0-9]/.test(rest) || KEY_SYMBOLS.includes(rest);
	return KEY_NAMES.includes(rest) || FUNCTION_KEY.test(rest);
}

function readPositiveInt(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: number,
): number {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "number") {
		errors.push(`${path}: expected number, got ${describe(value)}`);
		return fallback;
	}
	if (!Number.isInteger(value)) {
		errors.push(`${path}: expected integer, got ${value}`);
		return fallback;
	}
	if (value <= 0) {
		errors.push(`${path}: expected positive integer, got ${value}`);
		return fallback;
	}
	return value;
}

function readNonNegativeInt(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: number,
): number {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "number") {
		errors.push(`${path}: expected number, got ${describe(value)}`);
		return fallback;
	}
	if (!Number.isInteger(value)) {
		errors.push(`${path}: expected integer, got ${value}`);
		return fallback;
	}
	if (value < 0) {
		errors.push(`${path}: expected non-negative integer, got ${value}`);
		return fallback;
	}
	return value;
}

function readBoolean(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: boolean,
): boolean {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "boolean") {
		errors.push(`${path}: expected boolean, got ${describe(value)}`);
		return fallback;
	}
	return value;
}

function readString(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: string,
): string {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "string") {
		errors.push(`${path}: expected string, got ${describe(value)}`);
		return fallback;
	}
	return value;
}

function readName(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: string,
): string {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "string" || !TOOL_NAME.test(value)) {
		errors.push(
			`${path}: expected a name starting with a letter and containing only letters, digits or underscores, got ${describe(value)}`,
		);
		return fallback;
	}
	return value;
}

function readEnum<T extends string>(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: T,
	values: readonly T[],
): T {
	const value = raw[key];
	if (value === undefined) return fallback;
	if (typeof value !== "string" || !values.includes(value as T)) {
		errors.push(
			`${path}: expected one of ${values.join(" | ")}, got ${describe(value)}`,
		);
		return fallback;
	}
	return value as T;
}

function readStringArray(
	raw: Raw,
	key: string,
	path: string,
	errors: string[],
	fallback: string[],
): string[] {
	const value = raw[key];
	if (value === undefined) return [...fallback];
	if (!Array.isArray(value)) {
		errors.push(`${path}: expected array of strings, got ${describe(value)}`);
		return [...fallback];
	}
	const items: string[] = [];
	for (const [index, item] of value.entries()) {
		if (typeof item === "string") items.push(item);
		else
			errors.push(`${path}[${index}]: expected string, got ${describe(item)}`);
	}
	return items;
}

function isRecord(value: unknown): value is Raw {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
	if (typeof value === "string") return echo(value);
	if (value === null || typeof value !== "object") return String(value);
	if (Array.isArray(value)) return `array of ${value.length}`;
	const keys = Object.keys(value);
	return `object with keys ${keys.length === 0 ? "(none)" : keys.join(", ")}`;
}

const ECHO_LIMIT = 32;

function echo(value: string): string {
	const chars = Array.from(value);
	return chars.length <= ECHO_LIMIT
		? JSON.stringify(value)
		: `${JSON.stringify(chars.slice(0, ECHO_LIMIT).join(""))}…`;
}
