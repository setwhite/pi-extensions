import type { Theme } from "@earendil-works/pi-coding-agent";
import {
	type Component,
	CURSOR_MARKER,
	Editor,
	Input,
	type TUI,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { Config } from "../config/index.ts";
import { createMarkdownCache } from "../preview/index.ts";
import type { Question } from "../schema/index.ts";
import {
	type Action,
	createSession,
	type Outcome,
	reduce,
	type Session,
} from "../state/index.ts";
import { type PanelStyle, renderPanel } from "../view/index.ts";
import { isPrintable, matches } from "./input.ts";

const ELLIPSIS = "…";

const SELECT_LIST_THEME = {
	selectedPrefix: (text: string) => text,
	selectedText: (text: string) => text,
	description: (text: string) => text,
	scrollInfo: (text: string) => text,
	noMatch: (text: string) => text,
};

export class AskComponent implements Component {
	private session: Session;
	private finished = false;
	private input: Input | undefined;
	private editor: Editor | undefined;
	private questionOffset: number | undefined;
	private maxQuestionOffset = 0;
	private readonly config: Config;
	private readonly tui: TUI;
	private readonly theme: Theme;
	private readonly done: (result: Outcome) => void;

	/** 预览渲染结果按 (text, width) 缓存：重绘时同一段 preview 不再构造 Markdown。 */
	private markdown = createMarkdownCache();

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
		if (process.stdout.writable) process.stdout.write("\x07");
	}

	invalidate(): void {
		this.markdown = createMarkdownCache();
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
		const panel = renderPanel(
			this.session,
			{
				width,
				height,
				questionOffset: this.questionOffset,
				keys: {
					annotate: this.config.keys.annotate,
					submitEarly: this.config.keys.submitEarly,
					...(this.config.keys.collapse === "off"
						? {}
						: { collapse: this.config.keys.collapse }),
				},
				showHints: this.config.ui.showHints,
				minSideBySideWidth: this.config.ui.preview.minSideBySideWidth,
				editorLines: (editorWidth, maxLines) =>
					this.editorLines(editorWidth, maxLines),
			},
			this.panelStyle(),
		);
		this.maxQuestionOffset = panel.maxQuestionOffset;
		if (this.questionOffset !== undefined)
			this.questionOffset = Math.min(
				this.questionOffset,
				this.maxQuestionOffset,
			);
		return panel.lines;
	}

	handleInput(data: string): void {
		if (this.finished) return;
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
		if (this.questionOffset !== undefined) {
			if (matches(data, "up"))
				this.questionOffset = Math.max(0, this.questionOffset - 1);
			else if (matches(data, "down"))
				this.questionOffset = Math.min(
					this.maxQuestionOffset,
					this.questionOffset + 1,
				);
			else if (matches(data, "enter")) this.questionOffset = undefined;
			else if (matches(data, "escape")) this.dispatch({ kind: "escape" });
			return;
		}

		const { focus, collapsed, phase } = this.session;
		if (
			phase.kind === "list" &&
			!collapsed &&
			focus.kind === "option" &&
			focus.index === 0 &&
			this.maxQuestionOffset > 0 &&
			matches(data, "up")
		) {
			this.questionOffset = 0;
			return;
		}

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
		if (matches(data, this.config.keys.submitEarly)) {
			this.dispatch({ kind: "submitEarly" });
			return;
		}
		if (this.session.focus.kind === "custom" && isPrintable(data)) {
			this.dispatch({ kind: "confirm" });
			this.editor?.insertTextAtCursor(data);
			return;
		}
		if (matches(data, this.config.keys.annotate)) {
			this.dispatch({ kind: "annotate" });
		}
	}

	private dispatch(action: Action): void {
		const active = this.session.active;
		this.session = reduce(this.session, action);
		if (this.session.active !== active) this.maxQuestionOffset = 0;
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

	private editorLines(width: number, maxLines: number): string[] {
		if (this.input !== undefined) {
			this.input.focused = true;
			return this.input.render(width);
		}
		if (this.editor === undefined) return [];

		this.editor.focused = true;
		// Editor 按终端高度滚动。去掉边框后，再按面板预算裁，保留光标行。
		const lines = this.editor.render(width).slice(1, -1);
		if (lines.length <= maxLines) return lines;
		const cursor = lines.findIndex((line) => line.includes(CURSOR_MARKER));
		const lastStart = lines.length - maxLines;
		const start = cursor === -1 ? lastStart : Math.min(cursor, lastStart);
		return lines.slice(start, start + maxLines);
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
