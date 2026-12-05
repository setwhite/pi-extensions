import {
	type ExtensionAPI,
	getMarkdownTheme,
	type Theme,
} from "@earendil-works/pi-coding-agent";
import {
	type Component,
	Editor,
	Input,
	type KeyId,
	Markdown,
	matchesKey,
	Text,
	type TUI,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { type Config, loadConfig } from "./config.ts";
import { parseAskInput, type Question } from "./schema.ts";
import {
	type Action,
	type AskDetails,
	createSession,
	type Outcome,
	reduce,
	type Session,
} from "./state.ts";
import {
	callLabels,
	expandedLines,
	type PanelStyle,
	renderPanel,
	resultLines,
	summarize,
} from "./view.ts";

const PLACEHOLDER = "tool-name";
const ELLIPSIS = "…";
/** 默认上限下一轮最多 4 题 × 6 选项 = 24 段 preview；缓存装得下全量，改宽度时才淘汰。 */
export const MARKDOWN_CACHE_LIMIT = 24;

const ASK_PARAMETERS = Type.Object(
	{
		questions: Type.Array(
			Type.Object(
				{
					title: Type.Optional(
						Type.String({ description: "Short label for the question tab." }),
					),
					question: Type.String({ description: "The question to ask." }),
					multiple: Type.Optional(
						Type.Boolean({ description: "Allow more than one selection." }),
					),
					options: Type.Array(
						Type.Object(
							{
								label: Type.String({ description: "Option label." }),
								detail: Type.Optional(
									Type.String({
										description: "One line of context under the label.",
									}),
								),
								preview: Type.Optional(
									Type.String({
										description: "Markdown shown beside the option.",
									}),
								),
							},
							{ additionalProperties: false },
						),
					),
				},
				{ additionalProperties: false },
			),
		),
	},
	{ additionalProperties: false },
);

const SELECT_LIST_THEME = {
	selectedPrefix: (text: string) => text,
	selectedText: (text: string) => text,
	description: (text: string) => text,
	scrollInfo: (text: string) => text,
	noMatch: (text: string) => text,
};

export default function piAsk(pi: ExtensionAPI): void {
	const config = loadConfig();
	const toolName = config.tools.ask.name;
	const guidance = (text: string) => text.replaceAll(PLACEHOLDER, toolName);

	pi.registerTool<typeof ASK_PARAMETERS, AskDetails>({
		name: toolName,
		label: "Ask",
		description: guidance(config.guidance.description),
		promptSnippet:
			config.guidance.promptSnippet === ""
				? undefined
				: guidance(config.guidance.promptSnippet),
		promptGuidelines: config.guidance.promptGuidelines.map(guidance),
		parameters: ASK_PARAMETERS,
		exposure: "model-only",
		renderCall(args, theme, context) {
			const labels = Array.isArray(args.questions)
				? callLabels(args.questions)
				: "";
			const component = textComponent(context.lastComponent);
			component.setText(
				labels === ""
					? theme.fg("toolTitle", theme.bold("Ask"))
					: `${theme.fg("toolTitle", theme.bold("Ask"))} ${theme.fg("muted", labels)}`,
			);
			return component;
		},
		renderResult(result, options, theme, context) {
			const details = result.details;
			if (details === undefined) {
				const content = result.content[0];
				return new Text(content?.type === "text" ? content.text : "", 0, 0);
			}
			// 回放旧记录或坏参数时 args 可能没有 questions：退化成只靠 details 的最小渲染。
			const questions = Array.isArray(context.args?.questions)
				? context.args.questions
				: [];
			const lines = options.expanded
				? expandedLines(details, questions)
				: resultLines(details, questions);
			const text = lines
				.map((line) =>
					line.kind === "answer"
						? line.text
						: line.text
								.split("\n")
								.map((part) => theme.fg("muted", part))
								.join("\n"),
				)
				.join("\n");
			const component = textComponent(context.lastComponent);
			component.setText(text);
			return component;
		},
		execute: async (_toolCallId, params, signal, _onUpdate, ctx) => {
			const questions = parseAskInput(params, config.limits);
			if (ctx.mode !== "tui" || typeof ctx.ui?.custom !== "function") {
				throw new Error(
					`${toolName} needs the interactive TUI. Do not retry it in this session.`,
				);
			}

			pi.events.emit("herdr:blocked", { active: true, label: toolName });
			let component: AskComponent | undefined;
			// 宿主中止整轮时组件也得关掉，否则对话框挂在那儿等不到结果。
			const abortComponent = () => component?.abort();
			signal?.addEventListener("abort", abortComponent);
			try {
				const outcome = await ctx.ui.custom<Outcome>(
					(tui, theme, _keybindings, done) => {
						component = new AskComponent(questions, config, tui, theme, done);
						// 挂载前就已中止时 addEventListener 不会再补发。
						if (signal?.aborted) component.abort();
						return component;
					},
				);
				if (outcome.kind === "abort") {
					ctx.abort();
					return {
						content: [
							{ type: "text" as const, text: summarize(outcome, questions) },
						],
						details: { answers: [], aborted: true },
						terminate: true,
					};
				}
				return {
					content: [
						{ type: "text" as const, text: summarize(outcome, questions) },
					],
					details: {
						answers: outcome.answers,
						...(outcome.skipped.length > 0 ? { skipped: outcome.skipped } : {}),
						aborted: false,
					},
				};
			} finally {
				signal?.removeEventListener("abort", abortComponent);
				pi.events.emit("herdr:blocked", { active: false, label: toolName });
			}
		},
	});
}

class AskComponent implements Component {
	private session: Session;
	private finished = false;
	private input: Input | undefined;
	private editor: Editor | undefined;
	private readonly config: Config;
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly done: (result: Outcome) => void;

	/** 预览渲染结果按 (text, width) 缓存：重绘时同一段 preview 不再构造 Markdown。 */
	private readonly markdown = markdownCache(
		MARKDOWN_CACHE_LIMIT,
		(text, width) => new Markdown(text, 0, 0, getMarkdownTheme()).render(width),
	);

	constructor(
		questions: Question[],
		config: Config,
		tui: TUI,
		theme: Theme,
		done: (result: Outcome) => void,
	) {
		this.session = createSession(questions);
		this.config = config;
		this.tui = tui;
		this.theme = theme;
		this.done = done;
		this.ring();
	}

	/** 挂载时提醒一次；提交、中止与退出都不再响。 */
	private ring(): void {
		if (!this.config.ui.bell) return;
		try {
			process.stdout.write("\x07");
		} catch {
			// 响铃失败不影响结果
		}
	}

	invalidate(): void {
		this.input?.invalidate();
		this.editor?.invalidate();
	}

	/** 宿主中止时由 `execute` 调：走 `done(abort)` 同一个出口，重复调用无效。 */
	abort(): void {
		this.finish({ kind: "abort" });
	}

	render(width: number): string[] {
		const rows = this.tui.terminal?.rows ?? 24;
		const height = Math.max(
			6,
			Math.floor(rows * this.config.ui.maxHeightRatio),
		);
		return renderPanel(
			this.session,
			{
				width,
				height,
				keys: {
					annotate: this.config.keys.annotate,
					submitEarly: this.config.keys.submitEarly,
					...(this.config.keys.collapse === "off"
						? {}
						: { collapse: this.config.keys.collapse }),
				},
				showHints: this.config.ui.showHints,
				minSideBySideWidth: this.config.ui.preview.minSideBySideWidth,
				editorLines: (editorWidth) => this.editorLines(editorWidth),
			},
			this.panelStyle(),
		);
	}

	handleInput(data: string): void {
		if (this.input !== undefined) {
			if (matches(data, "escape")) {
				this.dispatch({ kind: "cancelNote", text: this.input.getValue() });
				return;
			}
			this.input.focused = true;
			this.input.handleInput(data);
			return;
		}
		if (this.editor !== undefined) {
			if (matches(data, "escape")) {
				this.dispatch({ kind: "cancelCustom", text: this.editor.getText() });
				return;
			}
			this.editor.focused = true;
			this.editor.handleInput(data);
			return;
		}
		this.handleListInput(data);
	}

	private handleListInput(data: string): void {
		const { collapse } = this.config.keys;
		if (collapse !== "off" && matches(data, collapse)) {
			this.dispatch({ kind: "toggleCollapse" });
			return;
		}
		const fixed: Array<[string, Action]> = [
			["escape", { kind: "escape" }],
			["up", { kind: "up" }],
			["down", { kind: "down" }],
			["tab", { kind: "nextQuestion" }],
			["shift+tab", { kind: "prevQuestion" }],
			["left", { kind: "prevQuestion" }],
			["right", { kind: "nextQuestion" }],
			["enter", { kind: "confirm" }],
		];
		for (const [key, action] of fixed) {
			if (!matches(data, key)) continue;
			this.dispatch(action);
			return;
		}
		const digit = /^[1-9]$/.exec(data);
		if (digit !== null) {
			this.dispatch({ kind: "digit", value: Number(digit[0]) });
			return;
		}
		if (this.session.focus.kind === "custom" && isPrintable(data)) {
			this.dispatch({ kind: "confirm" });
			this.editor?.insertTextAtCursor(data);
			return;
		}
		if (matches(data, this.config.keys.submitEarly)) {
			this.dispatch({ kind: "submitEarly" });
			return;
		}
		if (matches(data, this.config.keys.annotate)) {
			this.dispatch({ kind: "annotate" });
		}
	}

	private dispatch(action: Action): void {
		this.session = reduce(this.session, action);
		this.syncEditors();
		if (this.session.phase.kind === "done")
			this.finish(this.session.phase.outcome);
	}

	private finish(outcome: Outcome): void {
		if (this.finished) return;
		this.finished = true;
		this.done(outcome);
	}

	private syncEditors(): void {
		const phase = this.session.phase;
		if (phase.kind === "note") {
			if (this.input === undefined) {
				const input = new Input({ prompt: "" });
				input.setValue(phase.initial);
				input.onSubmit = (value: string) =>
					this.dispatch({ kind: "commitNote", text: value });
				input.onEscape = () =>
					this.dispatch({ kind: "cancelNote", text: input.getValue() });
				this.input = input;
			}
			this.editor = undefined;
			return;
		}
		if (phase.kind === "custom") {
			if (this.editor === undefined) {
				const editor = new Editor(this.tui, {
					borderColor: (text: string) => this.theme.style(text, { dim: true }),
					selectList: SELECT_LIST_THEME,
				});
				editor.setText(phase.initial);
				editor.onSubmit = (text: string) =>
					this.dispatch({ kind: "commitCustom", text });
				this.editor = editor;
			}
			this.input = undefined;
			return;
		}
		this.input = undefined;
		this.editor = undefined;
	}

	private editorLines(width: number): string[] {
		if (this.input !== undefined) {
			this.input.focused = true;
			return this.input.render(width);
		}
		if (this.editor !== undefined) {
			this.editor.focused = true;
			// 去掉 Editor 自带的上下通栏横线，view 只保留内容行。
			return this.editor.render(width).slice(1, -1);
		}
		return [];
	}

	private panelStyle(): PanelStyle {
		return {
			accent: (text) => this.theme.fg("accent", text),
			muted: (text) => this.theme.style(text, { dim: true }),
			bold: (text) => this.theme.bold(text),
			width: visibleWidth,
			// 截断要留住 ANSI：并排对齐时左侧的选中高亮与 dim 不能被剥成纯白。
			truncate: (text, width) => truncateToWidth(text, width, ELLIPSIS),
			wrap: (text, width) => (width <= 0 ? [] : wrapTextWithAnsi(text, width)),
			markdown: (text, width) => this.markdown(text, width),
		};
	}
}

function textComponent(previous: Component | undefined): Text {
	return previous instanceof Text ? previous : new Text("", 0, 0);
}

function matches(data: string, key: string): boolean {
	try {
		return matchesKey(data, key as KeyId);
	} catch {
		return false;
	}
}

/**
 * 按整段文本判断可打印：输入法一次提交可能带多个字符（多汉字、代理对 emoji、
 * 带修饰符的组合 emoji），整段都算可打印。控制字符与转义序列仍拒绝，规则与
 * pi-tui 的 Input 一致：C0（含 ESC）、DEL、C1。
 */
function isPrintable(data: string): boolean {
	if (data === "") return false;
	for (const char of data) {
		const code = char.codePointAt(0) ?? 0;
		if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f))
			return false;
	}
	return true;
}

/**
 * 按 (text, width) 缓存 Markdown 渲染结果，上限 `limit` 条。命中直接复用，
 * 并把该键挪到 Map 的尾部——插入序就是最近使用序；超上限从队首淘汰最久未用的。
 */
function markdownCache(
	limit: number,
	build: (text: string, width: number) => readonly string[],
): (text: string, width: number) => readonly string[] {
	const entries = new Map<string, readonly string[]>();
	return (text, width) => {
		const key = `${width}:${text}`;
		const cached = entries.get(key);
		if (cached !== undefined) {
			entries.delete(key);
			entries.set(key, cached);
			return cached;
		}
		const lines = build(text, width);
		entries.set(key, lines);
		if (entries.size > limit) {
			const oldest = entries.keys().next();
			if (!oldest.done) entries.delete(oldest.value);
		}
		return lines;
	};
}
