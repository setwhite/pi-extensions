import type { Dirent } from "node:fs";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type {
	ExtensionAPI,
	ExtensionContext,
	ExtensionToolContext,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import {
	type AutocompleteItem,
	CombinedAutocompleteProvider,
	type Component,
	type TUI,
} from "@earendil-works/pi-tui";
import { afterEach, assert, describe, expect, it, vi } from "vitest";
import piTodo, { compareByName } from "../src/index.ts";
import { exportFileName } from "../src/view/index.ts";

/** 只有「同名条目」那类用例需要它：真实文件系统列不出两个同名项。 */
const readdirOverride = vi.hoisted(() => ({
	ride: undefined as undefined | (() => unknown),
}));

vi.mock("node:fs", async (importOriginal) => {
	const actual = await importOriginal<typeof import("node:fs")>();
	return {
		...actual,
		readdirSync: (...args: Parameters<typeof actual.readdirSync>): unknown =>
			readdirOverride.ride === undefined
				? actual.readdirSync(...args)
				: readdirOverride.ride(),
	};
});

const dirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), `pi-todo-lite-${prefix}-`));
	dirs.push(dir);
	return dir;
}

function useConfig(config?: unknown): string {
	const dir = makeTempDir("index");
	if (config !== undefined) {
		mkdirSync(join(dir, "pi-todo"), { recursive: true });
		writeFileSync(
			join(dir, "pi-todo", "config.json"),
			JSON.stringify(config),
			"utf-8",
		);
	}
	vi.stubEnv("PI_CODING_AGENT_DIR", dir);
	return dir;
}

afterEach(() => {
	readdirOverride.ride = undefined;
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

type Handler = (event: unknown, ctx: ExtensionContext) => unknown;
type StateEntry = { type: string; customType: string; data?: unknown };
/** 还在用的 setWidget 调用会被记下来，用例里一律断言为空。 */
type WidgetCall = { key: string; content: unknown };
type OverlayOptions = {
	anchor?: string;
	width?: number | `${number}%`;
	margin?: { top: number; right: number; bottom: number; left: number };
	nonCapturing?: boolean;
	visible?: (termWidth: number, termHeight: number) => boolean;
};
type CustomOptions = {
	overlay?: boolean;
	overlayOptions?: OverlayOptions;
	onHandle?: (handle: unknown) => void;
};
type CustomCall = {
	options: CustomOptions;
	component?: Component;
	closed: boolean;
	visible: (termWidth: number) => boolean;
	/** 模拟宿主挂载失败：reject 这一次 custom。 */
	fail: () => void;
};
type StatusCall = { key: string; text: string | undefined };
type CommandOptions = {
	description?: string;
	handler: (args: string, ctx: ExtensionContext) => Promise<void>;
	getArgumentCompletions?: (prefix: string) => AutocompleteItem[] | null;
};
type CommandCall = { name: string; options: CommandOptions };
type Note = { message: string; type?: string };
type ShortcutOptions = {
	description?: string;
	handler: (ctx: ExtensionContext) => unknown;
};
type ShortcutCall = { key: string; options: ShortcutOptions };

interface Harness {
	api: ExtensionAPI;
	handlers: Map<string, Handler[]>;
	tools: ToolDefinition[];
	entries: StateEntry[];
	widgets: WidgetCall[];
	overlays: CustomCall[];
	statuses: StatusCall[];
	commands: CommandCall[];
	shortcuts: ShortcutCall[];
	notes: Note[];
	ctx: ExtensionContext;
	renders: () => number;
	lines: (width: number) => readonly string[];
	visibleAt: (termWidth: number) => boolean;
	activeOverlays: () => number;
	keypress: (data: string) => void;
	run: (args: string) => Promise<void>;
	complete: (prefix: string) => AutocompleteItem[] | null;
	fireShortcut: () => Promise<void>;
	/** 放行 deferCustom 攒下的工厂，模拟「这一轮异步挂载终于跑到」。 */
	flushCustom: () => void;
}

/** 只实现 index.ts 用到的那几样。 */
function harness(
	options: {
		hasUI?: boolean;
		noUI?: boolean;
		cwd?: string;
		theme?: unknown;
		terminalWidth?: number;
		/** 把 custom 的工厂攒到 flushCustom：用来复现挂载还没完成的那一轮。 */
		deferCustom?: boolean;
	} = {},
): Harness {
	const tools: ToolDefinition[] = [];
	const entries: StateEntry[] = [];
	const widgets: WidgetCall[] = [];
	const overlays: CustomCall[] = [];
	const statuses: StatusCall[] = [];
	const commands: CommandCall[] = [];
	const shortcuts: ShortcutCall[] = [];
	const notes: Note[] = [];
	const handlers = new Map<string, Handler[]>();
	const terminalWidth = options.terminalWidth ?? 120;
	const pendingMounts: Array<() => void> = [];
	let renders = 0;

	const tui = {
		requestRender: () => {
			renders += 1;
		},
		terminal: { columns: terminalWidth, rows: 40 },
	} as unknown as TUI;
	// 默认主题是恒等的：不关心样式的用例拿到的还是原文本
	const theme = options.theme ?? {
		strikethrough: (text: string) => text,
		style: (text: string) => text,
	};
	const api = {
		registerTool: (tool: ToolDefinition) => void tools.push(tool),
		on: (event: string, handler: Handler) => {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
			return () => {};
		},
		appendEntry: (customType: string, data?: unknown) =>
			void entries.push({ type: "custom", customType, data }),
		registerCommand: (name: string, commandOptions: CommandOptions) =>
			void commands.push({ name, options: commandOptions }),
		registerShortcut: (key: string, shortcutOptions: ShortcutOptions) =>
			void shortcuts.push({ key, options: shortcutOptions }),
	} as unknown as ExtensionAPI;

	/** 宿主把 overlayOptions 原样交给 showOverlay；visible 每次渲染问一次。 */
	const custom = (
		factory: (
			tui: TUI,
			theme: unknown,
			keybindings: unknown,
			done: (result: unknown) => void,
		) => Component,
		customOptions: CustomOptions = {},
	): Promise<unknown> => {
		const call: CustomCall = {
			closed: false,
			options: customOptions,
			visible: (term) =>
				customOptions.overlayOptions?.visible?.(term, 40) ?? true,
			fail: () => {},
		};
		overlays.push(call);
		return new Promise((resolve, reject) => {
			const mount = (): void => {
				call.component = factory(tui, theme, {}, () => {
					if (call.closed) return;
					call.closed = true;
					resolve(undefined);
				});
				customOptions.onHandle?.({});
			};
			call.fail = () => {
				if (call.closed) return;
				call.closed = true;
				reject(new Error("custom unavailable"));
			};
			if (options.deferCustom === true) pendingMounts.push(mount);
			else mount();
		});
	};

	const ctx = {
		hasUI: options.hasUI ?? true,
		cwd: options.cwd ?? process.cwd(),
		ui: options.noUI
			? {}
			: {
					// 新契约一条都不用 setWidget：留个记录器，用例断言它始终为空
					setWidget: (key: string, content: unknown) =>
						void widgets.push({ key, content }),
					custom,
					setStatus: (key: string, text: string | undefined) =>
						void statuses.push({ key, text }),
					notify: (message: string, type?: string) =>
						void notes.push({ message, type }),
				},
		sessionManager: { getBranch: () => entries },
	} as unknown as ExtensionContext;

	const live = (): CustomCall | undefined =>
		overlays.filter((call) => !call.closed).at(-1);

	const run = (args: string): Promise<void> =>
		(commands[0] as CommandCall).options.handler(args, ctx as never);

	const complete = (prefix: string): AutocompleteItem[] | null =>
		(commands[0] as CommandCall).options.getArgumentCompletions?.(prefix) ??
		null;

	return {
		api,
		handlers,
		tools,
		entries,
		widgets,
		overlays,
		statuses,
		commands,
		shortcuts,
		notes,
		ctx,
		renders: () => renders,
		lines: (width) => {
			const open = live();
			if (open?.component === undefined || !open.visible(terminalWidth))
				return [];
			return open.component.render(width);
		},
		visibleAt: (termWidth) => live()?.visible(termWidth) ?? false,
		activeOverlays: () => overlays.filter((call) => !call.closed).length,
		keypress: (data) => live()?.component?.handleInput?.(data),
		run,
		complete,
		fireShortcut: async () =>
			void (await shortcuts[0]?.options.handler(ctx as never)),
		flushCustom: () => {
			for (const mount of pendingMounts.splice(0)) mount();
		},
	};
}

/** 等异步的 reject 落到 .catch 里：setTimeout 一轮，微任务全部排完。 */
const flush = (): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, 0));

function emit(harness: Harness, event: string): void {
	for (const handler of harness.handlers.get(event) ?? [])
		handler({ type: event }, harness.ctx);
}

async function callTool(
	harness: Harness,
	params: unknown,
): Promise<{ content: Array<{ type: string; text: string }> }> {
	const tool = harness.tools[0] as ToolDefinition;
	const ctx = harness.ctx as ExtensionToolContext;
	return (await tool.execute(
		"call-1",
		params as never,
		undefined,
		undefined,
		ctx,
	)) as { content: Array<{ type: string; text: string }> };
}

const USAGE = "Usage: /todos [clear | export | import <file>]";

const SCHEMA = {
	type: "object",
	required: ["tasks"],
	properties: {
		tasks: {
			type: "array",
			maxItems: 20,
			description:
				"Send tasks in order, including unchanged tasks. An empty list clears it.",
			items: {
				type: "object",
				required: ["content", "status"],
				properties: {
					content: {
						type: "string",
						description:
							"Write one short imperative line. Limit 120 characters after trimming.",
					},
					status: {
						enum: ["pending", "in_progress", "completed"],
					},
				},
				additionalProperties: false,
			},
		},
	},
	additionalProperties: false,
};

describe("index：注册（AC1）", () => {
	it("PI_CODING_AGENT_DIR 含波浪号时加载该目录的配置", () => {
		const dir = useConfig({ tools: { todo: { name: "tasklist" } } });
		const home = dirname(dir);
		vi.stubEnv("HOME", home);
		vi.stubEnv("USERPROFILE", home);
		vi.stubEnv("PI_CODING_AGENT_DIR", `~/${basename(dir)}`);
		const { api, tools } = harness();

		piTodo(api);

		expect(tools.map((tool) => tool.name)).toEqual(["tasklist"]);
	});

	it("工具名取 tools.todo.name，sequential，label 是 Todo", () => {
		useConfig({ tools: { todo: { name: "tasklist" } } });
		const harnessed = harness();

		piTodo(harnessed.api);

		expect(harnessed.tools.map((tool) => tool.name)).toEqual(["tasklist"]);
		expect(harnessed.tools[0]?.executionMode).toBe("sequential");
		expect(harnessed.tools[0]?.label).toBe("Todo");
	});

	it("schema 使用配置的任务上限", () => {
		useConfig({ plan: { maxTasks: 3 } });
		const { api, tools } = harness();

		piTodo(api);

		expect(tools[0]?.parameters).toMatchObject({
			properties: { tasks: { maxItems: 3 } },
		});
	});

	it("description / guidelines / schema 与定稿逐字一致", () => {
		useConfig();
		const harnessed = harness();

		piTodo(harnessed.api);

		const tool = harnessed.tools[0];
		expect(tool?.description).toBe("Replace the session's todo list.");
		expect(tool?.promptGuidelines).toEqual([
			"todo: Use for work with 3+ steps.",
		]);
		expect(tool?.promptSnippet).toBeUndefined();
		expect(JSON.parse(JSON.stringify(tool?.parameters))).toEqual(SCHEMA);
	});

	it("guidelines 里的 tool-name: 替成配置里的工具名", () => {
		useConfig({
			lifecycle: { onFinish: "model" },
			tools: { todo: { name: "tasklist" } },
		});
		const harnessed = harness();

		piTodo(harnessed.api);

		expect(harnessed.tools[0]?.promptGuidelines).toEqual([
			"tasklist: Use for work with 3+ steps.",
			"tasklist: When all tasks are done, send `tasks: []`.",
		]);
	});

	it("onFinish 不是 model 时不注册「干完发空表能清」那条 guideline", () => {
		for (const onFinish of ["keep", "clear"] as const) {
			useConfig({ lifecycle: { onFinish } });
			const harnessed = harness();

			piTodo(harnessed.api);

			expect(harnessed.tools[0]?.promptGuidelines).toEqual([
				"todo: Use for work with 3+ steps.",
			]);
		}
	});

	it("model 档仍注册「干完发空表能清」那条 guideline", () => {
		useConfig({ lifecycle: { onFinish: "model" } });
		const harnessed = harness();

		piTodo(harnessed.api);

		expect(harnessed.tools[0]?.promptGuidelines).toContain(
			"todo: When all tasks are done, send `tasks: []`.",
		);
	});

	it("一条 guideline 里写了多次 tool-name 时每处都替换", () => {
		useConfig({
			guidance: { promptGuidelines: ["tool-name: a tool-name note"] },
		});
		const harnessed = harness();

		piTodo(harnessed.api);

		expect(harnessed.tools[0]?.promptGuidelines).toEqual(["todo: a todo note"]);
	});

	it("模型侧 description 与 guidelines 合计保持在 117 字符内（AC6）", () => {
		useConfig();
		const harnessed = harness();

		piTodo(harnessed.api);

		const tool = harnessed.tools[0];
		expect(
			(tool?.description.length ?? 0) +
				(tool?.promptGuidelines?.join("").length ?? 0),
		).toBeLessThanOrEqual(117);
	});

	it("description 与 guidelines 跟着配置走", () => {
		useConfig({
			guidance: {
				description: "自定义描述",
				promptGuidelines: ["tool-name: 自定义一条"],
			},
		});
		const harnessed = harness();

		piTodo(harnessed.api);

		expect(harnessed.tools[0]?.description).toBe("自定义描述");
		expect(harnessed.tools[0]?.promptGuidelines).toEqual(["todo: 自定义一条"]);
	});

	it("description 显式空串：保留空描述，不回退默认", () => {
		useConfig({ guidance: { description: "" } });
		const harnessed = harness();

		piTodo(harnessed.api);

		expect(harnessed.tools[0]?.description).toBe("");
	});

	it("promptSnippet 显式空串：不出现", () => {
		useConfig({ guidance: { promptSnippet: "" } });
		const harnessed = harness();

		piTodo(harnessed.api);

		expect(harnessed.tools[0]?.promptSnippet).toBeUndefined();
	});

	it("promptGuidelines 显式空数组：不出现，不回退默认三条", () => {
		useConfig({ guidance: { promptGuidelines: [] } });
		const harnessed = harness();

		piTodo(harnessed.api);

		expect(harnessed.tools[0]?.promptGuidelines).toEqual([]);
	});
});

describe("index：一次调用（AC2）", () => {
	it("appendEntry 出一条 pi-todo-state，data.tasks 是校验后的 tasks（content 已 trim），返回值是 formatTasks 的文本", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);

		const result = await callTool(harnessed, {
			tasks: [{ content: "a", status: "pending" }],
		});

		expect(harnessed.entries).toEqual([
			{
				type: "custom",
				customType: "pi-todo-state",
				data: { tasks: [{ content: "a", status: "pending" }] },
			},
		]);
		expect(result.content[0]?.text).toBe("Todo 0/1\n[ ] a");
	});

	it("plan.requireSingleInProgress: true 时两条 in_progress 被 plan.ts 拦下，不落账", async () => {
		useConfig({ plan: { requireSingleInProgress: true } });
		const harnessed = harness({ cwd: makeTempDir("cwd") });
		piTodo(harnessed.api);

		await expect(
			callTool(harnessed, {
				tasks: [
					{ content: "a", status: "in_progress" },
					{ content: "b", status: "in_progress" },
				],
			}),
		).rejects.toThrow("todo: 2 tasks are in_progress, max is 1");
		expect(harnessed.entries).toEqual([]);
		expect(harnessed.widgets).toEqual([]);
	});

	it("ui.widget.completedStyle 决定已完成行怎么包：strikethrough / dim / plain", async () => {
		const tasks = [
			{ content: "a", status: "pending" },
			{ content: "b", status: "completed" },
		];
		const theme = {
			strikethrough: (text: string) => `~~${text}~~`,
			style: (text: string, options: { dim?: boolean }) =>
				options.dim ? `·${text}·` : text,
		};

		for (const [completedStyle, expected] of [
			["strikethrough", "~~[x] b~~"],
			["dim", "·[x] b·"],
			["plain", "[x] b"],
		] as const) {
			useConfig({ ui: { widget: { completedStyle } } });
			const harnessed = harness({ cwd: makeTempDir("cwd"), theme });
			piTodo(harnessed.api);
			emit(harnessed, "session_start");

			await callTool(harnessed, { tasks });

			expect(harnessed.lines(80)).toEqual(["Todo 1/2", "[ ] a", expected]);
		}
	});

	it("校验失败：抛出错误、不写 entry、不重画", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");

		await expect(
			callTool(harnessed, { tasks: [{ content: " ", status: "pending" }] }),
		).rejects.toThrow("todo: task 1: content is empty");

		expect(harnessed.entries).toEqual([]);
		expect(harnessed.renders()).toBe(0);
	});

	it("tasks: [] 清空表：entry 里是空表，widget 渲染成空", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });
		expect(harnessed.lines(80)).toEqual(["Todo 0/1", "[ ] a"]);

		await callTool(harnessed, { tasks: [] });

		expect(harnessed.entries.at(-1)).toEqual({
			type: "custom",
			customType: "pi-todo-state",
			data: { tasks: [] },
		});
		expect(harnessed.lines(80)).toEqual([]);
	});

	it("表变了就重画一次 widget", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");

		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		// 首条任务才挂上浮窗，没有旧表可重画
		expect(harnessed.activeOverlays()).toBe(1);
		expect(harnessed.renders()).toBe(0);

		await callTool(harnessed, {
			tasks: [{ content: "a", status: "completed" }],
		});

		expect(harnessed.renders()).toBe(1);
	});
});

describe("index：会话事件与浮窗", () => {
	it("三个事件从空 entries 回放都不抛错", () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);

		for (const event of ["session_start", "session_compact", "session_tree"]) {
			expect(() => emit(harnessed, event)).not.toThrow();
		}

		// 空表一次 ctx.ui.custom 都不调：那个交互要到 done() 才结束
		expect(harnessed.overlays).toEqual([]);
		expect(harnessed.lines(80)).toEqual([]);
	});

	it("回放最后一条快照：session_tree 之后浮窗显示旧任务", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, {
			tasks: [
				{ content: "a", status: "pending" },
				{ content: "b", status: "completed" },
			],
		});

		emit(harnessed, "session_tree");

		expect(harnessed.lines(80)).toEqual(["Todo 1/2", "[ ] a", "[x] b"]);
		expect(harnessed.activeOverlays()).toBe(1);
	});

	it("widget 按终端列宽截断，注入的是宿主的 truncateToWidth", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, {
			tasks: [{ content: "这是一个很长的中文任务名称", status: "pending" }],
		});

		// "[ ] " 4 列 + 5 个汉字 10 列 + "…" 1 列 = 15 列
		expect(harnessed.lines(15)).toEqual(["Todo 0/1", "[ ] 这是一个很…"]);

		await callTool(harnessed, {
			tasks: [{ content: "😀".repeat(20), status: "pending" }],
		});

		// emoji 占 2 列：4 + 2×2 + "…" = 9 列，不超 10
		expect(harnessed.lines(10)).toEqual(["Todo 0/1", "[ ] 😀😀…"]);
	});

	it("widget.enabled 为 false 时不挂浮窗、不写 status，工具照常注册", async () => {
		useConfig({ ui: { widget: { enabled: false } } });
		const harnessed = harness();
		piTodo(harnessed.api);

		expect(() => emit(harnessed, "session_start")).not.toThrow();
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		expect(harnessed.overlays).toEqual([]);
		expect(harnessed.statuses).toEqual([]);
		expect(harnessed.tools).toHaveLength(1);
	});

	it("没有 UI（hasUI 为 false 或缺 ui）时静默跳过", async () => {
		useConfig();
		const noUI = harness({ hasUI: false });
		const noMethods = harness({ noUI: true });

		piTodo(noUI.api);
		piTodo(noMethods.api);

		expect(() => emit(noUI, "session_start")).not.toThrow();
		expect(() => emit(noMethods, "session_start")).not.toThrow();
		await callTool(noUI, { tasks: [{ content: "a", status: "pending" }] });
		await callTool(noMethods, { tasks: [{ content: "a", status: "pending" }] });

		expect(noUI.overlays).toEqual([]);
		expect(noUI.statuses).toEqual([]);
		expect(noMethods.overlays).toEqual([]);
		expect(noMethods.statuses).toEqual([]);
	});
});

describe("index：status 模式（AC3）", () => {
	it("提交任务后底栏是一行表头 + 进行中的任务；清空后写 undefined", async () => {
		useConfig({ ui: { mode: "status" } });
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");

		await callTool(harnessed, {
			tasks: [
				{ content: "a", status: "completed" },
				{ content: "b", status: "in_progress" },
			],
		});

		expect(harnessed.statuses.at(-1)).toEqual({
			key: "todo",
			text: "Todo 1/2 · 1 doing · b",
		});
		expect(harnessed.overlays).toEqual([]);

		await callTool(harnessed, { tasks: [] });

		expect(harnessed.statuses.at(-1)).toEqual({ key: "todo", text: undefined });
	});

	it("alt+t 打开只读浮层，再按 alt+t 或 Esc 关闭，账本不动、底栏不退", async () => {
		useConfig({ ui: { mode: "status" } });
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, {
			tasks: [
				{ content: "a", status: "pending" },
				{ content: "b", status: "completed" },
			],
		});
		const before = harnessed.entries.length;
		const status = harnessed.statuses.at(-1);

		await harnessed.fireShortcut();

		expect(harnessed.activeOverlays()).toBe(1);
		expect(harnessed.lines(80)).toEqual(["Todo 1/2", "[ ] a", "[x] b"]);

		await harnessed.fireShortcut();

		expect(harnessed.activeOverlays()).toBe(0);
		expect(harnessed.entries).toHaveLength(before);
		expect(harnessed.statuses.at(-1)).toEqual(status);

		// 浮层抢焦点时宿主的快捷键到不了编辑器，Esc 由组件自己认
		await harnessed.fireShortcut();
		harnessed.keypress("\u001b");

		expect(harnessed.activeOverlays()).toBe(0);
		expect(harnessed.entries).toHaveLength(before);
	});

	it("浮层开着时清空表：浮层跟着关掉，不留空框", async () => {
		useConfig({ ui: { mode: "status" } });
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });
		await harnessed.fireShortcut();

		expect(harnessed.activeOverlays()).toBe(1);

		await callTool(harnessed, { tasks: [] });

		expect(harnessed.activeOverlays()).toBe(0);
		expect(harnessed.statuses.at(-1)).toEqual({ key: "todo", text: undefined });
	});

	it("q 与折叠键也能关掉浮层；空表时不弹", async () => {
		useConfig({ ui: { mode: "status" } });
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");

		await harnessed.fireShortcut();
		expect(harnessed.activeOverlays()).toBe(0);

		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		await harnessed.fireShortcut();
		harnessed.keypress("q");
		expect(harnessed.activeOverlays()).toBe(0);

		await harnessed.fireShortcut();
		harnessed.keypress("\u001bt");
		expect(harnessed.activeOverlays()).toBe(0);
	});

	it("同一轮异步没挂上时连按折叠键：只挂一个浮层，晚到的旧工厂退场", async () => {
		useConfig({ ui: { mode: "status" } });
		const harnessed = harness({ deferCustom: true });
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		await harnessed.fireShortcut();
		await harnessed.fireShortcut();
		await harnessed.fireShortcut();
		harnessed.flushCustom();
		await flush();

		expect(harnessed.activeOverlays()).toBe(1);
		expect(harnessed.lines(80)).toEqual(["Todo 0/1", "[ ] a"]);

		// 竞态过去之后，快捷键照常关得掉
		await harnessed.fireShortcut();

		expect(harnessed.activeOverlays()).toBe(0);
	});

	it("/todos clear 关掉还没挂上的浮层：晚到的旧工厂不再挂", async () => {
		useConfig({ ui: { mode: "status" } });
		const harnessed = harness({ deferCustom: true });
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		await harnessed.fireShortcut();
		await harnessed.run("clear");
		harnessed.flushCustom();
		await flush();

		expect(harnessed.activeOverlays()).toBe(0);
		expect(harnessed.statuses.at(-1)).toEqual({ key: "todo", text: undefined });
	});

	it("浮层挂载失败后可以再按一次重试，只清自己那一份状态", async () => {
		useConfig({ ui: { mode: "status" } });
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		await harnessed.fireShortcut();
		harnessed.overlays[0]?.fail();
		await flush();

		expect(harnessed.activeOverlays()).toBe(0);
		expect(harnessed.notes.at(-1)).toEqual({
			message: "pi-todo: cannot show the overlay: custom unavailable",
			type: "error",
		});

		await harnessed.fireShortcut();

		expect(harnessed.overlays).toHaveLength(2);
		expect(harnessed.activeOverlays()).toBe(1);
		expect(harnessed.lines(80)).toEqual(["Todo 0/1", "[ ] a"]);
	});
});

describe("index：overlay 模式（AC4）", () => {
	it("浮窗选项透传 anchor、width、margin 与 nonCapturing", async () => {
		useConfig({
			ui: {
				overlay: {
					anchor: "bottom-left",
					width: "40%",
					minTerminalWidth: 80,
					margin: { top: 0, right: 1, bottom: 0, left: 2 },
				},
			},
		});
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		expect(harnessed.overlays[0]?.options.overlay).toBe(true);
		expect(harnessed.overlays[0]?.options.overlayOptions).toMatchObject({
			anchor: "bottom-left",
			width: "40%",
			margin: { top: 0, right: 1, bottom: 0, left: 2 },
			nonCapturing: true,
		});
	});

	it("空表不挂浮窗，有表才挂；窄屏 visible 为 false", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");

		expect(harnessed.overlays).toEqual([]);
		expect(harnessed.visibleAt(120)).toBe(false);

		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		expect(harnessed.activeOverlays()).toBe(1);
		expect(harnessed.visibleAt(120)).toBe(true);
		expect(harnessed.visibleAt(99)).toBe(false);
		expect(harnessed.visibleAt(100)).toBe(true);
	});

	it("提交空表：卸载浮窗并清掉底栏那一行", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });
		harnessed.visibleAt(80);
		expect(harnessed.statuses.at(-1)).toEqual({
			key: "todo",
			text: "Todo 0/1",
		});

		await callTool(harnessed, { tasks: [] });

		expect(harnessed.activeOverlays()).toBe(0);
		expect(harnessed.statuses.at(-1)).toEqual({ key: "todo", text: undefined });
		expect(harnessed.lines(80)).toEqual([]);
	});

	it("折叠即卸载，展开重挂：不叠双窗", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		await harnessed.fireShortcut();

		expect(harnessed.activeOverlays()).toBe(0);
		expect(harnessed.statuses.at(-1)).toEqual({
			key: "todo",
			text: "Todo 0/1",
		});

		await harnessed.fireShortcut();

		expect(harnessed.activeOverlays()).toBe(1);
		expect(harnessed.overlays).toHaveLength(2);
		expect(harnessed.lines(80)).toEqual(["Todo 0/1", "[ ] a"]);
	});

	it("窄屏掉到 minTerminalWidth 以下时底栏补一行，宽屏或清空时撤掉", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, {
			tasks: [{ content: "a", status: "in_progress" }],
		});

		harnessed.visibleAt(80);

		expect(harnessed.statuses.at(-1)).toEqual({
			key: "todo",
			text: "Todo 0/1 · 1 doing · a",
		});

		harnessed.visibleAt(120);

		expect(harnessed.statuses.at(-1)).toEqual({ key: "todo", text: undefined });

		harnessed.visibleAt(80);
		await callTool(harnessed, { tasks: [] });

		expect(harnessed.visibleAt(80)).toBe(false);
		expect(harnessed.statuses.at(-1)).toEqual({ key: "todo", text: undefined });
	});

	it("挂载失败后，下一次提交会重试挂窗", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		harnessed.overlays[0]?.fail();
		await flush();

		expect(harnessed.activeOverlays()).toBe(0);

		await callTool(harnessed, {
			tasks: [{ content: "a", status: "in_progress" }],
		});

		expect(harnessed.overlays).toHaveLength(2);
		expect(harnessed.lines(80)).toEqual(["Todo 0/1 · 1 doing", "[-] a"]);
	});

	it("连续 restore 只留一个浮窗，session_shutdown 全部释放", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);

		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });
		emit(harnessed, "session_compact");
		emit(harnessed, "session_tree");

		expect(harnessed.overlays).toHaveLength(3);
		expect(harnessed.overlays[0]?.closed).toBe(true);
		expect(harnessed.overlays[1]?.closed).toBe(true);
		expect(harnessed.activeOverlays()).toBe(1);

		emit(harnessed, "session_shutdown");

		expect(harnessed.activeOverlays()).toBe(0);
	});

	it("session_shutdown 清掉底栏那一行", async () => {
		useConfig({ ui: { mode: "status" } });
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		emit(harnessed, "session_shutdown");

		expect(harnessed.statuses.at(-1)).toEqual({ key: "todo", text: undefined });
	});
});

function makeTasks(count: number): Array<{ content: string; status: string }> {
	return Array.from({ length: count }, (_, index) => ({
		content: `task ${index + 1}`,
		status: "pending",
	}));
}

describe("index：lifecycle.onFinish（T12）", () => {
	it("clear：整表完成后等用户发消息才写空快照；空表、没全完成、刚干完都不动", async () => {
		useConfig({ lifecycle: { onFinish: "clear" } });
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");

		// 空表：不能把「还没开始」当「干完了」
		emit(harnessed, "input");
		expect(harnessed.entries).toEqual([]);

		await callTool(harnessed, {
			tasks: [
				{ content: "a", status: "completed" },
				{ content: "b", status: "pending" },
			],
		});
		emit(harnessed, "input");
		expect(harnessed.entries).toHaveLength(1);
		expect(harnessed.lines(80)).toEqual(["Todo 1/2", "[x] a", "[ ] b"]);

		await callTool(harnessed, {
			tasks: [{ content: "a", status: "completed" }],
		});
		// 干完那一刻不清：表留在屏幕上，等用户看完
		emit(harnessed, "agent_settled");
		expect(harnessed.entries).toHaveLength(2);
		expect(harnessed.lines(80)).toEqual(["Todo 1/1", "[x] a"]);

		emit(harnessed, "input");
		expect(harnessed.entries).toHaveLength(3);
		expect(harnessed.entries.at(-1)).toEqual({
			type: "custom",
			customType: "pi-todo-state",
			data: { tasks: [] },
		});
		expect(harnessed.lines(80)).toEqual([]);

		// 空快照就是最后一条有效快照：切分支 / compaction 之后表不会复活
		emit(harnessed, "session_tree");
		expect(harnessed.lines(80)).toEqual([]);

		// 清空只动账、不摘 widget：下一波任务照常顶回来（fade 的收起做不到这一点）
		await callTool(harnessed, { tasks: [{ content: "c", status: "pending" }] });
		expect(harnessed.lines(80)).toEqual(["Todo 0/1", "[ ] c"]);
	});

	it("默认档是 clear：什么都不配也监听 input；model / keep 不监听", () => {
		useConfig();
		const byDefault = harness();
		piTodo(byDefault.api);
		expect(byDefault.handlers.has("input")).toBe(true);
		expect(byDefault.handlers.has("agent_settled")).toBe(false);

		for (const onFinish of ["model", "keep"] as const) {
			useConfig({ lifecycle: { onFinish } });
			const harnessed = harness({ cwd: makeTempDir("cwd") });
			piTodo(harnessed.api);

			expect(harnessed.handlers.has("input")).toBe(false);
			expect(harnessed.handlers.has("agent_settled")).toBe(false);
		}
	});
});

describe("index：折叠键（T11）", () => {
	it("折叠即卸载浮窗，底栏留一行，账本一寸不动", async () => {
		useConfig();
		const harnessed = harness({ cwd: makeTempDir("cwd") });
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, {
			tasks: [
				{ content: "a", status: "pending" },
				{ content: "b", status: "completed" },
			],
		});

		expect(harnessed.shortcuts.map((call) => call.key)).toEqual(["alt+t"]);
		expect(harnessed.shortcuts[0]?.options.description).toBe(
			"Toggle the todo widget",
		);

		expect(harnessed.lines(80)).toEqual(["Todo 1/2", "[ ] a", "[x] b"]);

		await harnessed.fireShortcut();

		expect(harnessed.activeOverlays()).toBe(0);
		expect(harnessed.statuses.at(-1)).toEqual({
			key: "todo",
			text: "Todo 1/2",
		});
		expect(harnessed.entries).toHaveLength(1);
		expect(harnessed.entries[0]?.data).toEqual({
			tasks: [
				{ content: "a", status: "pending" },
				{ content: "b", status: "completed" },
			],
		});

		await harnessed.fireShortcut();

		expect(harnessed.activeOverlays()).toBe(1);
		expect(harnessed.lines(80)).toEqual(["Todo 1/2", "[ ] a", "[x] b"]);
		expect(harnessed.entries).toHaveLength(1);
	});

	it("折叠后模型再更新：底栏那一行跟着变，不被擦掉", async () => {
		useConfig();
		const harnessed = harness({ cwd: makeTempDir("cwd") });
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, {
			tasks: [{ content: "a", status: "pending" }],
		});
		await harnessed.fireShortcut();

		await callTool(harnessed, {
			tasks: [{ content: "a", status: "in_progress" }],
		});

		expect(harnessed.statuses.at(-1)).toEqual({
			key: "todo",
			text: "Todo 0/1 · 1 doing · a",
		});
	});

	it("折叠后回放会话事件：折叠重置，浮窗重挂成整表", async () => {
		useConfig();
		const harnessed = harness({ cwd: makeTempDir("cwd") });
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, {
			tasks: [{ content: "a", status: "in_progress" }],
		});
		await harnessed.fireShortcut();

		expect(harnessed.activeOverlays()).toBe(0);

		emit(harnessed, "session_compact");

		expect(harnessed.activeOverlays()).toBe(1);
		expect(harnessed.lines(80)).toEqual(["Todo 0/1 · 1 doing", "[-] a"]);
		expect(harnessed.entries).toHaveLength(1);
	});

	it("会话结束重置折叠：新会话起来是整表", async () => {
		useConfig();
		const harnessed = harness({ cwd: makeTempDir("cwd") });
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });
		await harnessed.fireShortcut();

		expect(harnessed.activeOverlays()).toBe(0);

		emit(harnessed, "session_shutdown");
		emit(harnessed, "session_start");

		expect(harnessed.activeOverlays()).toBe(1);
		expect(harnessed.lines(80)).toEqual(["Todo 0/1", "[ ] a"]);
	});

	it("配置成 off：压根不注册按键", async () => {
		useConfig({ ui: { shortcut: { toggle: "off" } } });
		const harnessed = harness({ cwd: makeTempDir("cwd") });
		piTodo(harnessed.api);

		expect(harnessed.shortcuts).toEqual([]);
	});
});

describe("index：/todos 命令（T8）", () => {
	it("注册命令 todos，description 里列出子命令（pi 不传 argumentHint）", () => {
		useConfig();
		const harnessed = harness();

		piTodo(harnessed.api);

		expect(harnessed.commands.map((command) => command.name)).toEqual([
			"todos",
		]);
		expect(harnessed.commands[0]?.options.description).toBe(
			"Show or edit the todo list: clear | export | import <file>",
		);
	});

	it("commands.todos.enabled 为 false 时不注册命令，工具与 widget 照常", async () => {
		useConfig({ commands: { todos: { enabled: false } } });
		const harnessed = harness();

		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		expect(harnessed.commands).toEqual([]);
		expect(harnessed.tools).toHaveLength(1);
		expect(harnessed.activeOverlays()).toBe(1);
	});

	it("/todos：notify 出整张表，不截断不省条目（widget 仍按 maxLines 截断）", async () => {
		useConfig({ ui: { widget: { maxLines: 3 } } });
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: makeTasks(20) });

		await harnessed.run("");

		const note = harnessed.notes[0];
		const lines = note?.message.split("\n") ?? [];
		expect(note?.type).toBe("info");
		expect(lines).toHaveLength(21);
		expect(lines[0]).toBe("Todo 0/20");
		expect(lines[1]).toBe("[ ] task 1");
		expect(lines[20]).toBe("[ ] task 20");
		expect(harnessed.lines(80)).toHaveLength(3);
	});

	it("/todos clear：写一条空表账、widget 消失、notify 一句", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		await harnessed.run("clear");

		expect(harnessed.entries.at(-1)).toEqual({
			type: "custom",
			customType: "pi-todo-state",
			data: { tasks: [] },
		});
		expect(harnessed.lines(80)).toEqual([]);
		expect(harnessed.notes).toEqual([{ message: "Cleared", type: "info" }]);
	});

	it("不认识的子命令：warning 用法提示，不动状态", async () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		await harnessed.run("nope");

		expect(harnessed.notes).toEqual([
			{
				message: "Usage: /todos [clear | export | import <file>]",
				type: "warning",
			},
		]);
		expect(harnessed.entries).toHaveLength(1);
	});

	it("ctx.ui 缺失（print / JSON / RPC）时不抛错，状态照旧落账", async () => {
		useConfig();
		const harnessed = harness({ noUI: true });
		piTodo(harnessed.api);

		await expect(harnessed.run("")).resolves.toBeUndefined();
		await expect(harnessed.run("clear")).resolves.toBeUndefined();

		expect(harnessed.entries).toEqual([
			{ type: "custom", customType: "pi-todo-state", data: { tasks: [] } },
		]);
	});
});

describe("index：/todos 补全", () => {
	it("空参数列三个子命令；import 补完留一个空格好接着敲路径", () => {
		useConfig();
		const harnessed = harness();
		piTodo(harnessed.api);

		expect(harnessed.complete("")).toEqual([
			{ value: "clear", label: "clear", description: "Clear the list" },
			{
				value: "export",
				label: "export",
				description: "Export the list to a Markdown file",
			},
			{
				value: "import ",
				label: "import",
				description: "Import a Markdown checklist",
			},
		]);
		expect(harnessed.complete("i")).toEqual([
			{
				value: "import ",
				label: "import",
				description: "Import a Markdown checklist",
			},
		]);
		expect(harnessed.complete("nope")).toBeNull();
		expect(harnessed.complete("clear ")).toBeNull();
	});

	it("export / import 关掉时不出现在候选中，后面的路径也不补", () => {
		useConfig({
			commands: { export: { enabled: false }, import: { enabled: false } },
		});
		const harnessed = harness();
		piTodo(harnessed.api);

		expect(harnessed.complete("")?.map((item) => item.value)).toEqual([
			"clear",
		]);
		expect(harnessed.complete("import ")).toBeNull();
	});

	it("import 的路径补全：只列一层，目录带斜杠，带空格的补引号，点开头的按需列出", () => {
		useConfig();
		const cwd = makeTempDir("cwd");
		mkdirSync(join(cwd, "plans"));
		writeFileSync(join(cwd, "plans", "q3.md"), "", "utf-8");
		writeFileSync(join(cwd, "a.md"), "", "utf-8");
		writeFileSync(join(cwd, "a b.md"), "", "utf-8");
		writeFileSync(join(cwd, ".hidden.md"), "", "utf-8");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);
		emit(harnessed, "session_start");

		expect(harnessed.complete("import ")).toEqual([
			{ value: `import "a b.md"`, label: "a b.md" },
			{ value: "import a.md", label: "a.md" },
			{ value: "import plans/", label: "plans/" },
		]);
		expect(harnessed.complete("import plans/")).toEqual([
			{ value: "import plans/q3.md", label: "q3.md" },
		]);
		expect(harnessed.complete("import .")).toEqual([
			{ value: "import .hidden.md", label: ".hidden.md" },
		]);
		// 引号已经闭合，或者目录不存在：没有候选
		expect(harnessed.complete('import "a b.md"')).toBeNull();
		expect(harnessed.complete("import missing/")).toBeNull();
		// 开了引号就一路带引号，补到文件时闭合
		expect(harnessed.complete('import "a')).toEqual([
			{ value: `import "a b.md"`, label: "a b.md" },
			{ value: `import "a.md"`, label: "a.md" },
		]);
	});

	it.each([
		["/todos import my", '/todos import "my plans/tasks.md"'],
		["/todos import 'my", "/todos import 'my plans/tasks.md'"],
	])("先补全带空格的目录，再补全文件（%s）", async (prefix, expected) => {
		useConfig();
		const cwd = makeTempDir("cwd");
		mkdirSync(join(cwd, "my plans"));
		writeFileSync(join(cwd, "my plans", "tasks.md"), "", "utf-8");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		const provider = new CombinedAutocompleteProvider(
			harnessed.commands.map(({ name, options }) => ({ name, ...options })),
			cwd,
		);
		const options = { signal: new AbortController().signal };
		async function complete(line: string, cursor: number, label: string) {
			const suggestions = await provider.getSuggestions(
				[line],
				0,
				cursor,
				options,
			);
			assert.exists(suggestions);
			const item = suggestions.items.find((item) => item.label === label);
			assert.exists(item);
			return provider.applyCompletion(
				[line],
				0,
				cursor,
				item,
				suggestions.prefix,
			);
		}

		const {
			lines: [directory],
			cursorCol,
		} = await complete(prefix, prefix.length, "my plans/");
		assert.exists(directory);
		const typed = `${directory.slice(0, cursorCol)}t${directory.slice(cursorCol)}`;
		const result = await complete(typed, cursorCol + 1, "tasks.md");

		expect(result.lines).toEqual([expected]);
	});

	it("开了单引号就一路用单引号：不换成双引号，补出来的路径能原样导入", async () => {
		useConfig();
		const cwd = makeTempDir("cwd");
		writeFileSync(join(cwd, "a b.md"), "- [ ] 空格\n", "utf-8");
		writeFileSync(join(cwd, "a.md"), "- [ ] 普通\n", "utf-8");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);
		emit(harnessed, "session_start");

		expect(harnessed.complete("import '")).toEqual([
			{ value: "import 'a b.md'", label: "a b.md" },
			{ value: "import 'a.md'", label: "a.md" },
		]);

		await harnessed.run("import 'a b.md'");

		expect(harnessed.notes.at(-1)).toEqual({
			message: `Imported 1 task from ${join(cwd, "a b.md")}`,
			type: "info",
		});
		expect(harnessed.entries.at(-1)?.data).toEqual({
			tasks: [{ content: "空格", status: "pending" }],
		});
	});

	it("同名条目的先后保持稳定：比较器相等时返回 0，不返回 1", () => {
		useConfig();
		const dirents = [
			{ name: "a.md", isDirectory: () => false },
			{ name: "b", isDirectory: () => true },
			{ name: "b", isDirectory: () => false },
			{ name: "c.md", isDirectory: () => false },
		] as unknown as Dirent[];
		readdirOverride.ride = () => dirents;
		const harnessed = harness({ cwd: makeTempDir("cwd") });
		piTodo(harnessed.api);
		emit(harnessed, "session_start");

		expect(harnessed.complete("import ")?.map((item) => item.label)).toEqual([
			"a.md",
			"b/",
			"b",
			"c.md",
		]);

		// 一个目录列不出两个同名项，相等那一支只能直接问比较器
		const same = { name: "b" };
		expect(compareByName(same, { ...same })).toBe(0);
		expect(compareByName({ name: "a" }, same)).toBe(-1);
		expect(compareByName(same, { name: "a" })).toBe(1);
	});
});

describe("index：/todos export（T9）", () => {
	function exported(cwd: string): Array<[string, string]> {
		return readdirSync(cwd)
			.sort()
			.map((name) => [name, readFileSync(join(cwd, name), "utf-8")]);
	}

	it("写到 cwd，文件名带时间戳，内容是 toMarkdown，notify 带绝对路径", async () => {
		useConfig();
		const cwd = makeTempDir("cwd");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);
		await callTool(harnessed, {
			tasks: [
				{ content: "a", status: "pending" },
				{ content: "b", status: "completed" },
			],
		});

		await harnessed.run("export");

		const files = exported(cwd);
		expect(files).toHaveLength(1);
		const [name, text] = files[0] as [string, string];
		expect(name).toMatch(/^todo-\d{8}-\d{4}\.md$/);
		expect(text).toBe("- [ ] a\n- [x] b");
		expect(harnessed.notes).toEqual([
			{ message: `Exported 2 tasks to ${join(cwd, name)}`, type: "info" },
		]);
	});

	it("同名不覆盖：占住的名字让位（-2），旧文件原样留着", async () => {
		useConfig();
		const cwd = makeTempDir("cwd");
		const taken = exportFileName("todo-{timestamp}.md", new Date());
		writeFileSync(join(cwd, taken), "old", "utf-8");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		await harnessed.run("export");

		expect(readFileSync(join(cwd, taken), "utf-8")).toBe("old");
		const fresh = exported(cwd).filter(([name]) => name !== taken);
		expect(fresh).toHaveLength(1);
		expect((fresh[0] as [string, string])[1]).toBe("- [ ] a");
	});

	it("commands.export.dir 与 fileNamePattern 跟着配置走，目录不存在就建", async () => {
		useConfig({
			commands: {
				export: { dir: join("out", "todo"), fileNamePattern: "list.md" },
			},
		});
		const cwd = makeTempDir("cwd");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);
		await callTool(harnessed, { tasks: [{ content: "a", status: "pending" }] });

		await harnessed.run("export");

		expect(readFileSync(join(cwd, "out", "todo", "list.md"), "utf-8")).toBe(
			"- [ ] a",
		);
		expect(harnessed.notes[0]?.message).toBe(
			`Exported 1 task to ${join(cwd, "out", "todo", "list.md")}`,
		);
	});

	it("IO 失败只 notify error，不抛给宿主：目录位置已经是文件（EEXIST）", async () => {
		useConfig({ commands: { export: { dir: "occupied" } } });
		const cwd = makeTempDir("cwd");
		writeFileSync(join(cwd, "occupied"), "占位", "utf-8");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);

		await harnessed.run("export");

		expect(harnessed.notes).toHaveLength(1);
		expect(harnessed.notes[0]?.type).toBe("error");
		expect(harnessed.notes[0]?.message).toContain("EEXIST");
	});

	it("fileNamePattern 为空或带路径分隔符：error 提示，一个文件都不写（也不建目录）", async () => {
		for (const pattern of [
			"",
			"../escaped-{timestamp}.md",
			"sub/x-{timestamp}.md",
		]) {
			useConfig({ commands: { export: { fileNamePattern: pattern } } });
			const cwd = makeTempDir("cwd");
			const harnessed = harness({ cwd });
			piTodo(harnessed.api);

			await harnessed.run("export");

			expect(harnessed.notes).toEqual([
				{
					message: `commands.export.fileNamePattern must be a file name, got "${pattern}"`,
					type: "error",
				},
			]);
			expect(readdirSync(cwd)).toEqual([]);
			// ../ 逃出去的文件、模板里写的子目录，都不该出现
			expect(
				readdirSync(join(cwd, "..")).filter((name) =>
					name.startsWith("escaped-"),
				),
			).toEqual([]);
			expect(existsSync(join(cwd, "sub"))).toBe(false);
		}
	});

	it("clear / export 多给参数：用法 warning，不动状态、不写文件", async () => {
		useConfig();
		const cwd = makeTempDir("cwd");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);
		await callTool(harnessed, {
			tasks: [{ content: "kept", status: "pending" }],
		});

		await harnessed.run("clear now please");
		await harnessed.run("export extra");

		expect(harnessed.notes).toEqual([
			{ message: USAGE, type: "warning" },
			{ message: USAGE, type: "warning" },
		]);
		expect(harnessed.entries).toHaveLength(1);
		expect(readdirSync(cwd)).toEqual([]);
	});

	it("commands.export.enabled 为 false：warning 提示，一个文件都不写", async () => {
		useConfig({ commands: { export: { enabled: false } } });
		const cwd = makeTempDir("cwd");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);

		await harnessed.run("export");

		expect(harnessed.notes).toEqual([
			{
				message: "export is disabled (commands.export.enabled = false)",
				type: "warning",
			},
		]);
		expect(readdirSync(cwd)).toEqual([]);
	});
});

describe("index：/todos import（T10）", () => {
	it("导入与模型写入共用进行中限制，空文档不创建快照", async () => {
		useConfig({ plan: { requireSingleInProgress: true } });
		const cwd = makeTempDir("cwd");
		const h = harness({ cwd });
		piTodo(h.api);
		writeFileSync(join(cwd, "many.md"), "- [-] A\n- [-] B");
		writeFileSync(join(cwd, "empty.md"), "# Nothing here");
		await h.run("import many.md");
		expect(h.notes.at(-1)?.message).toContain("2 tasks are in_progress");
		await h.run("import empty.md");
		expect(h.notes.at(-1)?.type).toBe("warning");
		expect(h.entries).toEqual([]);
	});
	it("同一份计划只写一次，模型已看过时不重复注入", async () => {
		useConfig();
		const h = harness();
		piTodo(h.api);
		const input = { tasks: [{ content: "Review", status: "in_progress" }] };
		const result = await callTool(h, input);
		await callTool(h, input);
		expect(h.entries).toHaveLength(1);
		const context = h.handlers.get("context")?.[0];
		const user = { role: "user", content: "Continue", timestamp: Infinity };
		expect(context?.({ messages: [user] }, h.ctx)).toMatchObject({
			messages: [
				{ role: "custom", content: expect.stringContaining("[-] Review") },
				user,
			],
		});
		expect(
			context?.(
				{
					messages: [
						{ role: "toolResult", toolName: "todo", content: result.content },
						user,
					],
				},
				h.ctx,
			),
		).toBeUndefined();
	});
	it("T9 的产物原样读回：条数与状态一致，落账并重画", async () => {
		useConfig();
		const cwd = makeTempDir("cwd");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);
		emit(harnessed, "session_start");
		await callTool(harnessed, {
			tasks: [
				{ content: "a", status: "pending" },
				{ content: "b", status: "completed" },
			],
		});
		await harnessed.run("export");
		await harnessed.run("clear");
		const name = readdirSync(cwd)[0] as string;
		expect(harnessed.lines(80)).toEqual([]);

		await harnessed.run(`import ${name}`);

		expect(harnessed.entries.at(-1)).toEqual({
			type: "custom",
			customType: "pi-todo-state",
			data: {
				tasks: [
					{ content: "a", status: "pending" },
					{ content: "b", status: "completed" },
				],
			},
		});
		expect(harnessed.notes.at(-1)).toEqual({
			message: `Imported 2 tasks from ${join(cwd, name)}`,
			type: "info",
		});
		expect(harnessed.lines(80)).toEqual(["Todo 1/2", "[ ] a", "[x] b"]);
	});

	it("表非空时拒绝：warning，不动现有表", async () => {
		useConfig();
		const cwd = makeTempDir("cwd");
		writeFileSync(join(cwd, "in.md"), "- [ ] x\n", "utf-8");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);
		await callTool(harnessed, {
			tasks: [{ content: "kept", status: "pending" }],
		});

		await harnessed.run("import in.md");

		expect(harnessed.notes).toEqual([
			{
				message: "Table is not empty. Run /todos clear first.",
				type: "warning",
			},
		]);
		expect(harnessed.entries).toHaveLength(1);
		expect(harnessed.entries[0]?.data).toEqual({
			tasks: [{ content: "kept", status: "pending" }],
		});
	});

	it("不认识的行忽略；超上限（21 条）时报 plan.ts 的消息且不落账", async () => {
		useConfig();
		const cwd = makeTempDir("cwd");
		writeFileSync(
			join(cwd, "mixed.md"),
			`# 标题\n随便一句话\n- [ ] a\n- [x] b\n`,
			"utf-8",
		);
		writeFileSync(
			join(cwd, "too-many.md"),
			Array.from({ length: 21 }, (_, index) => `- [ ] task ${index + 1}`).join(
				"\n",
			),
			"utf-8",
		);
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);

		await harnessed.run("import mixed.md");
		await harnessed.run("clear");
		await harnessed.run("import too-many.md");

		expect(harnessed.entries.at(-2)?.data).toEqual({
			tasks: [
				{ content: "a", status: "pending" },
				{ content: "b", status: "completed" },
			],
		});
		expect(harnessed.notes.at(-1)).toEqual({
			message: "todo: tasks has 21 items, max is 20",
			type: "error",
		});
		expect(harnessed.entries.at(-1)?.data).toEqual({ tasks: [] });
	});

	it("文件读不到：error 提示，不落账", async () => {
		useConfig();
		const cwd = makeTempDir("cwd");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);

		await harnessed.run("import nope.md");

		expect(harnessed.notes[0]?.type).toBe("error");
		expect(harnessed.notes[0]?.message).toContain(
			`Cannot read ${join(cwd, "nope.md")}`,
		);
		expect(harnessed.entries).toEqual([]);
	});

	it("路径里的连续空格是路径的一部分，配对引号会被剥掉", async () => {
		useConfig();
		const cwd = makeTempDir("cwd");
		writeFileSync(join(cwd, "a  b.md"), "- [ ] 双空格\n", "utf-8");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);

		await harnessed.run("import a  b.md");

		expect(harnessed.notes.at(-1)).toEqual({
			message: `Imported 1 task from ${join(cwd, "a  b.md")}`,
			type: "info",
		});
		expect(harnessed.entries.at(-1)?.data).toEqual({
			tasks: [{ content: "双空格", status: "pending" }],
		});

		await harnessed.run("clear");
		await harnessed.run('import "a  b.md"');

		expect(harnessed.notes.at(-1)).toEqual({
			message: `Imported 1 task from ${join(cwd, "a  b.md")}`,
			type: "info",
		});
	});

	it("带引号的路径保留文件名开头的空格", async () => {
		useConfig();
		const cwd = makeTempDir("cwd");
		writeFileSync(join(cwd, " checklist.md"), "- [ ] 正确文件\n", "utf-8");
		writeFileSync(join(cwd, "checklist.md"), "- [ ] 另一个文件\n", "utf-8");
		const harnessed = harness({ cwd });
		piTodo(harnessed.api);

		await harnessed.run('import " checklist.md"');

		expect(harnessed.entries.at(-1)?.data).toEqual({
			tasks: [{ content: "正确文件", status: "pending" }],
		});
	});

	it("缺文件名 / import 关掉：warning，不落账", async () => {
		useConfig({ commands: { import: { enabled: false } } });
		const cwd = makeTempDir("cwd");
		writeFileSync(join(cwd, "in.md"), "- [ ] x\n", "utf-8");
		const off = harness({ cwd });
		piTodo(off.api);

		await off.run("import in.md");
		expect(off.notes).toEqual([
			{
				message: "import is disabled (commands.import.enabled = false)",
				type: "warning",
			},
		]);

		useConfig();
		const on = harness({ cwd });
		piTodo(on.api);

		await on.run("import");

		expect(on.notes).toEqual([{ message: USAGE, type: "warning" }]);
		expect(off.entries).toEqual([]);
		expect(on.entries).toEqual([]);
	});
});
