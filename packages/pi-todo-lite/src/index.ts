import {
	type Dirent,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	type AutocompleteItem,
	type Component,
	type KeyId,
	matchesKey,
	stripTerminalSequences,
	type TUI,
	truncateToWidth,
} from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { type Config, loadConfig } from "./config/index.ts";
import {
	formatTasks,
	replayTasks,
	STATE_CUSTOM_TYPE,
	type Task,
	validateTasks,
} from "./plan/index.ts";
import {
	ELLIPSIS,
	exportFileName,
	parseChecklist,
	renderList,
	renderStatus,
	renderWidget,
	toMarkdown,
	type WidgetConfig,
} from "./view/index.ts";

const STATUS_KEY = "todo";

const COMMAND_NAME = "todos";

const EXPORT_NAME_ATTEMPTS = 100;

const USAGE = `Usage: /${COMMAND_NAME} [clear | export | import <file>]`;

const SUBCOMMANDS = [
	{ name: "clear", description: "Clear the list" },
	{ name: "export", description: "Export the list to a Markdown file" },
	{ name: "import", description: "Import a Markdown checklist" },
] as const;

function exportDir(cwd: string, dir: string): string {
	return dir === "" ? cwd : resolve(cwd, dir);
}

function assertPlainName(name: string, pattern: string): void {
	if (name === "" || name === "." || name === ".." || /[\\/]/.test(name)) {
		throw new Error(
			`commands.export.fileNamePattern must be a file name, got "${pattern}"`,
		);
	}
}

/** 用户给带空格的路径时会加引号。 */
function stripQuotes(value: string): string {
	const quote = value[0];
	if (
		value.length >= 2 &&
		(quote === '"' || quote === "'") &&
		value.endsWith(quote)
	)
		return value.slice(1, -1).trim();
	return value;
}

function writeExportFile(
	cwd: string,
	dir: string,
	pattern: string,
	text: string,
): string {
	const target = exportDir(cwd, dir);
	const name = exportFileName(pattern, new Date());
	// 先判名字：模板写坏时别为一个注定失败的名字建目录
	assertPlainName(name, pattern);
	mkdirSync(target, { recursive: true });

	const dot = name.lastIndexOf(".");
	const stem = dot === -1 ? name : name.slice(0, dot);
	const suffix = dot === -1 ? "" : name.slice(dot);

	for (let attempt = 1; attempt <= EXPORT_NAME_ATTEMPTS; attempt += 1) {
		const path = join(
			target,
			attempt === 1 ? name : `${stem}-${attempt}${suffix}`,
		);
		try {
			// wx：文件已存在就抛 EEXIST，不覆盖别人的东西
			writeFileSync(path, text, { encoding: "utf-8", flag: "wx" });
			return path;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
	}

	throw new Error(`pi-todo: no free file name for ${name} in ${target}`);
}

/** 相等时给 0：同名项的先后交给 sort 的稳定性。给 1 会让顺序取决于引擎实现。 */
export function compareByName(
	a: { name: string },
	b: { name: string },
): number {
	if (a.name < b.name) return -1;
	return a.name > b.name ? 1 : 0;
}

const TOOL_NAME_PLACEHOLDER = "tool-name";

const CLEAR_HINT_MARK = "`tasks: []`";

/** 宿主按 grapheme 算显示宽度；它给结果加 ANSI reset，截断后要去掉才好在外面套样式。 */
const truncateForDisplay = (text: string, width: number): string =>
	stripTerminalSequences(truncateToWidth(text, width, ELLIPSIS));

export default function piTodo(pi: ExtensionAPI): void {
	const config = loadConfig();
	const toolName = config.tools.todo.name;
	const widgetConfig: WidgetConfig = {
		maxLines: config.ui.widget.maxLines,
		header: config.ui.widget.header,
		glyphs: config.ui.widget.glyphs,
		showCompleted: config.ui.widget.showCompleted,
		truncate: truncateForDisplay,
	};
	/** 只经 commit / restore 改变；浮窗与底栏每次渲染读它。 */
	let tasks: Task[] = [];
	let tui: TUI | undefined;

	/** 折叠只收起表体，浮窗留一行。只切视图，不碰账。 */
	let collapsed = false;

	/** handler 按 ctx.cwd 解析 import 路径；补全拿不到 ctx，只能记最近一次会话的目录。 */
	let sessionCwd = process.cwd();

	/** 挂载是异步的：释放时换一代，晚到的旧工厂自己退场，浮窗不会叠。 */
	type Mounted = { done: () => void };
	let mounted: Mounted | undefined;
	let popup: Mounted | undefined;
	let generation = 0;
	/** 最近一次写到底栏的文本。宿主每帧都会问 visible()，靠它去重。 */
	let lastStatus: string | undefined;
	/** 自动清空这类路径拿不到 ctx，留一份最近会话的。 */
	let activeCtx: ExtensionContext | undefined;

	/** 结构化类型，省得 import pi 内部的 Theme。 */
	type StyleTheme = {
		strikethrough(text: string): string;
		style(text: string, options: { dim?: boolean }): string;
	};

	const styleCompleted = (
		theme: StyleTheme,
		style: Config["ui"]["widget"]["completedStyle"],
	): ((text: string) => string) => {
		if (style === "plain") return (text) => text;
		if (style === "strikethrough") return (text) => theme.strikethrough(text);
		return (text) => theme.style(text, { dim: true });
	};

	/** 只读 live 状态、不缓存，所以 invalidate 空转。 */
	const widget = (theme: StyleTheme): Component & { dispose?(): void } => {
		const lineStyle = styleCompleted(theme, config.ui.widget.completedStyle);
		return {
			render: (width: number) =>
				renderWidget(
					tasks,
					{ ...widgetConfig, styleCompleted: lineStyle },
					width,
				) ?? [],
			invalidate: () => {},
		};
	};

	const notify = (
		ctx: ExtensionContext,
		message: string,
		type: "info" | "warning" | "error",
	): void => {
		if (typeof ctx.ui?.notify !== "function") return;
		ctx.ui.notify(message, type);
	};

	const canDraw = (
		ctx: ExtensionContext | undefined,
	): ctx is ExtensionContext =>
		config.ui.widget.enabled &&
		ctx?.hasUI === true &&
		typeof ctx.ui?.custom === "function";

	const canWriteStatus = (
		ctx: ExtensionContext | undefined,
	): ctx is ExtensionContext =>
		config.ui.widget.enabled &&
		ctx?.hasUI === true &&
		typeof ctx.ui?.setStatus === "function";

	const writeStatus = (
		ctx: ExtensionContext | undefined,
		text: string | undefined,
	): void => {
		if (!canWriteStatus(ctx) || text === lastStatus) return;
		lastStatus = text;
		ctx.ui.setStatus(STATUS_KEY, text);
	};

	const overlayError = (error: unknown): string =>
		`pi-todo: cannot show the overlay: ${error instanceof Error ? error.message : String(error)}`;

	/** 窄屏时浮窗让位，底栏留一行，口径同折叠后的那一行。 */
	const syncNarrowStatus = (ctx: ExtensionContext, termWidth: number): void => {
		const narrow =
			tasks.length > 0 && termWidth < config.ui.overlay.minTerminalWidth;
		writeStatus(
			ctx,
			narrow ? renderStatus(tasks, widgetConfig, termWidth) : undefined,
		);
	};

	const releaseOverlay = (): void => {
		generation += 1;
		const previous = mounted;
		mounted = undefined;
		tui = undefined;
		previous?.done();
	};

	const mountOverlay = (ctx: ExtensionContext): void => {
		releaseOverlay();
		if (!canDraw(ctx)) return;

		const mine = generation;
		const entry: Mounted = { done: () => {} };
		mounted = entry;
		void ctx.ui
			.custom(
				(handle, theme, _keybindings, done) => {
					entry.done = () => done(undefined);
					// 晚到的旧工厂：不挂，立刻退场（宿主看到 closed 就不会 showOverlay）
					if (mine !== generation) {
						entry.done();
						return { render: () => [], invalidate: () => {} };
					}
					tui = handle;
					return widget(theme);
				},
				{
					overlay: true,
					overlayOptions: {
						anchor: config.ui.overlay.anchor,
						width: config.ui.overlay.width,
						margin: config.ui.overlay.margin,
						nonCapturing: true,
						visible: (termWidth) => {
							if (mine !== generation) return false;
							syncNarrowStatus(ctx, termWidth);
							return (
								tasks.length > 0 &&
								termWidth >= config.ui.overlay.minTerminalWidth
							);
						},
					},
				},
			)
			.catch((error: unknown) => {
				// 宿主没挂上：别把这次的句柄当已挂，否则后续更新只在旧句柄上要求重绘，永远不再试
				if (mounted === entry) mounted = undefined;
				notify(ctx, overlayError(error), "error");
			});
	};

	const refreshStatus = (ctx: ExtensionContext | undefined): void => {
		writeStatus(ctx, renderStatus(tasks, widgetConfig));
	};

	/**
	 * 浮窗的唯一开关。空表、折叠、没有 UI 都不该占着 ctx.ui.custom：
	 * 那个交互要到 done() 才结束，pi 会把它当成一直在等用户。
	 */
	const syncOverlay = (): void => {
		if (config.ui.mode === "status") return;
		const ctx = activeCtx;
		const width = tui?.terminal.columns;
		if (ctx !== undefined && !collapsed && tasks.length > 0 && canDraw(ctx)) {
			if (mounted === undefined) mountOverlay(ctx);
			else tui?.requestRender();
			return;
		}
		if (mounted !== undefined) releaseOverlay();
		if (ctx === undefined) return;
		// 折叠时留一行，口径同底栏；浮窗已卸载，宽度只有它能给，没有就交给底栏自己截
		writeStatus(
			ctx,
			collapsed && tasks.length > 0
				? renderStatus(tasks, widgetConfig, width)
				: undefined,
		);
	};

	const closePopup = (): void => {
		const previous = popup;
		popup = undefined;
		previous?.done();
	};

	/** Esc、q，或再按一次折叠键。浮层抢焦点时宿主的快捷键到不了编辑器，只能在这儿认。 */
	const closeKey = (data: string): boolean =>
		data === "q" ||
		matchesKey(data, "escape") ||
		(config.ui.shortcut.toggle !== "off" &&
			matchesKey(data, config.ui.shortcut.toggle as KeyId));

	const openPopup = (ctx: ExtensionContext): void => {
		if (popup !== undefined || !canDraw(ctx) || tasks.length === 0) return;

		const entry: Mounted = { done: () => {} };
		popup = entry;
		void ctx.ui
			.custom(
				(_handle, theme, _keybindings, done) => {
					entry.done = () => {
						if (popup === entry) popup = undefined;
						done(undefined);
					};
					// 晚到的旧工厂：这一轮已经被关掉或换新了，不挂，立刻退场（同 mountOverlay）
					if (popup !== entry) {
						entry.done();
						return { render: () => [], invalidate: () => {} };
					}
					const table = widget(theme);
					return {
						render: (width: number) => table.render(width),
						invalidate: () => table.invalidate(),
						handleInput: (data: string) => {
							if (closeKey(data)) entry.done();
						},
					};
				},
				{
					overlay: true,
					overlayOptions: {
						anchor: config.ui.overlay.anchor,
						width: config.ui.overlay.width,
						margin: config.ui.overlay.margin,
					},
				},
			)
			.catch((error: unknown) => {
				if (popup === entry) popup = undefined;
				notify(ctx, overlayError(error), "error");
			});
	};

	const commit = (next: Task[], ctx?: ExtensionContext): void => {
		pi.appendEntry(STATE_CUSTOM_TYPE, { tasks: next });
		tasks = next;
		if (ctx !== undefined) activeCtx = ctx;
		// 表空了就别留个空框
		if (next.length === 0) closePopup();
		if (config.ui.mode === "status") refreshStatus(activeCtx);
		else syncOverlay();
	};

	const restore = (ctx: ExtensionContext): void => {
		activeCtx = ctx;
		releaseOverlay();
		tasks = replayTasks(ctx.sessionManager.getBranch());
		closePopup();
		// 折叠是会话内的视图状态，新会话从展开开始
		collapsed = false;
		if (config.ui.mode === "status") refreshStatus(ctx);
		else syncOverlay();
	};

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
		// additionalProperties: false 与 plan.ts 的未知键拒绝同一件事
		parameters: Type.Object(
			{
				tasks: Type.Array(
					Type.Object(
						{
							content: Type.String(),
							status: Type.Union([
								Type.Literal("pending"),
								Type.Literal("in_progress"),
								Type.Literal("completed"),
							]),
						},
						{ additionalProperties: false },
					),
				),
			},
			{ additionalProperties: false },
		),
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
				content: [{ type: "text", text: formatTasks(tasks) }],
				details: undefined,
			};
		},
	});

	const subcommands = SUBCOMMANDS.filter(
		(sub) =>
			(sub.name !== "export" || config.commands.export.enabled) &&
			(sub.name !== "import" || config.commands.import.enabled),
	);

	/** 只列当前一层，路径原样拼回，不动用户敲的大小写与分隔符。 */
	const completeImport = (typed: string): AutocompleteItem[] | null => {
		const quote = typed[0] === '"' || typed[0] === "'" ? typed[0] : "";
		const body = quote === "" ? typed : typed.slice(1);
		// 引号已闭合：路径写完了，没有可补的
		if (quote !== "" && body.endsWith(quote)) return null;
		const cut = Math.max(body.lastIndexOf("/"), body.lastIndexOf("\\"));
		const typedDir = cut === -1 ? "" : body.slice(0, cut + 1);
		const partial = body.slice(cut + 1);
		let entries: Dirent[];
		try {
			entries = readdirSync(
				typedDir === "" ? sessionCwd : resolve(sessionCwd, typedDir),
				{ withFileTypes: true },
			);
		} catch {
			// 目录不存在或读不了：没有候选，让用户自己敲
			return null;
		}
		const items = entries
			.filter((entry) => entry.name.startsWith(partial))
			.filter((entry) => partial.startsWith(".") || !entry.name.startsWith("."))
			.sort(compareByName)
			.map((entry) => {
				const isDir = entry.isDirectory();
				const path = `${typedDir}${entry.name}${isDir ? "/" : ""}`;
				// stripQuotes 只剥最外一层，所以开了哪种引号就一路用它：带空格或已经开了引号就补上
				const mark = quote === "" ? '"' : quote;
				const value =
					quote !== "" || /[\s"']/.test(path) ? `${mark}${path}${mark}` : path;
				return {
					value: `import ${value}`,
					label: isDir ? `${entry.name}/` : entry.name,
				};
			});
		return items.length > 0 ? items : null;
	};

	const completeArgument = (prefix: string): AutocompleteItem[] | null => {
		const space = prefix.indexOf(" ");
		if (space === -1) {
			const items = subcommands
				.filter((sub) => sub.name.startsWith(prefix))
				.map((sub) => ({
					// import 后面还要跟路径，补完留一个空格
					value: sub.name === "import" ? "import " : sub.name,
					label: sub.name,
					description: sub.description,
				}));
			return items.length > 0 ? items : null;
		}
		if (prefix.slice(0, space) !== "import" || !config.commands.import.enabled)
			return null;
		return completeImport(prefix.slice(space + 1));
	};

	if (config.commands.todos.enabled) {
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
					notify(ctx, renderList(tasks, widgetConfig), "info");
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
					if (tasks.length > 0) {
						notify(
							ctx,
							"Table is not empty. Run /todos clear first.",
							"warning",
						);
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

	if (config.ui.shortcut.toggle !== "off") {
		// 键位字符串原样交给 pi：它认不出的键匹配不上任何输入，不用我们校验
		pi.registerShortcut(config.ui.shortcut.toggle as KeyId, {
			description: "Toggle the todo widget",
			handler: (ctx) => {
				activeCtx = ctx;
				if (config.ui.mode === "status") {
					if (popup === undefined) openPopup(ctx);
					else closePopup();
					return;
				}
				collapsed = !collapsed;
				syncOverlay();
			},
		});
	}

	if (config.lifecycle.onFinish === "clear") {
		pi.on("input", (_event, ctx) => {
			if (
				tasks.length === 0 ||
				tasks.some((task) => task.status !== "completed")
			)
				return;
			commit([], ctx);
		});
	}

	pi.on("session_start", (_event, ctx) => {
		sessionCwd = ctx.cwd;
		restore(ctx);
	});
	pi.on("session_compact", (_event, ctx) => restore(ctx));
	pi.on("session_tree", (_event, ctx) => restore(ctx));
	pi.on("session_shutdown", (_event, ctx) => {
		releaseOverlay();
		closePopup();
		collapsed = false;
		writeStatus(ctx, undefined);
		activeCtx = undefined;
	});
}
