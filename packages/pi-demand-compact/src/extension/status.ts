import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { messageOf } from "./text.ts";

function activeUi(ctx: ExtensionContext) {
	try {
		return ctx.mode === "tui" ? ctx.ui : undefined;
	} catch (error) {
		if (error instanceof Error && error.message.includes("stale")) {
			return undefined;
		}
		throw error;
	}
}

/** 进度类提示：仅在 TUI 显示，遵守 ui.notices。 */
export function notifyProgress(
	ctx: ExtensionContext,
	text: string,
	config?: Config | null,
): void {
	if (config?.ui.notices === false) return;
	const ui = activeUi(ctx);
	if (ui) ui.notify(`Compact · ${text}`, "info");
}

/** 失败和关闭提示始终显示，不受 ui.notices 影响。 */
export function notifyWarning(
	ctx: ExtensionContext,
	text: string,
	_config?: Config | null,
): void {
	const ui = activeUi(ctx);
	if (ui) ui.notify(`Compact · ${text}`, "warning");
}

export function pageCount(count: number): string {
	return `${count} ${count === 1 ? "page" : "pages"}`;
}

export function toolCount(count: number): string {
	return `${count} ${count === 1 ? "tool" : "tools"}`;
}

export function log(
	ctx: ExtensionContext,
	config: Config,
	level: "warn" | "debug",
	message: string,
): void {
	if (config.log.level === "silent") return;
	if (level === "debug" && config.log.level !== "debug") return;
	ctx.ui.notify(
		`pi-demand-compact: ${message}`,
		level === "warn" ? "warning" : "info",
	);
}

/** 写页失败的唯一提示；提交失败时接线层用它报错。 */
export function notifyWriteFailure(
	ctx: ExtensionContext,
	error: unknown,
): void {
	ctx.ui.notify(
		`pi-demand-compact: failed to write a page: ${messageOf(error)}`,
		"error",
	);
}
