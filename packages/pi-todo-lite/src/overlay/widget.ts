import {
	type Component,
	stripTerminalSequences,
	truncateToWidth,
} from "@earendil-works/pi-tui";
import type { Config } from "../config/index.ts";
import type { Task } from "../plan/index.ts";
import { ELLIPSIS, renderWidget, type WidgetConfig } from "../view/index.ts";

export const STATUS_KEY = "todo";

/** 结构化类型，省得 import pi 内部的 Theme。 */
type StyleTheme = {
	strikethrough(text: string): string;
	style(text: string, options: { dim?: boolean }): string;
};

/** 宿主按 grapheme 算显示宽度；它给结果加 ANSI reset，截断后要去掉才好在外面套样式。 */
function truncateForDisplay(text: string, width: number): string {
	return stripTerminalSequences(truncateToWidth(text, width, ELLIPSIS));
}

export function createWidgetConfig(config: Config): WidgetConfig {
	return {
		maxLines: config.ui.widget.maxLines,
		header: config.ui.widget.header,
		glyphs: config.ui.widget.glyphs,
		showCompleted: config.ui.widget.showCompleted,
		truncate: truncateForDisplay,
	};
}

function styleCompleted(
	theme: StyleTheme,
	style: Config["ui"]["widget"]["completedStyle"],
): (text: string) => string {
	if (style === "plain") return (text) => text;
	if (style === "strikethrough") return (text) => theme.strikethrough(text);
	return (text) => theme.style(text, { dim: true });
}

export function createWidget(
	config: Config,
	widgetConfig: WidgetConfig,
	getTasks: () => Task[],
): (theme: StyleTheme) => Component & { dispose?(): void } {
	return (theme) => {
		const lineStyle = styleCompleted(theme, config.ui.widget.completedStyle);
		return {
			render: (width: number) =>
				renderWidget(
					getTasks(),
					{ ...widgetConfig, styleCompleted: lineStyle },
					width,
				) ?? [],
			invalidate: () => {},
		};
	};
}
