import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { messageOf } from "./text.ts";

export function notifyProgress(
	ctx: ExtensionContext,
	text: string,
	config?: Config | null,
): void {
	if (config?.ui.notices === false) return;
	if (ctx.mode === "tui") ctx.ui.notify(`RAM · ${text}`, "info");
}

export function pageCount(count: number): string {
	return `${count} ${count === 1 ? "page" : "pages"}`;
}

export function toolCount(count: number): string {
	return `${count} ${count === 1 ? "tool" : "tools"}`;
}

export function formatTokens(tokens: number): string {
	return tokens >= 1_024 ? `~${Math.round(tokens / 1_024)}k` : String(tokens);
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
		`pi-download-more-ram: ${message}`,
		level === "warn" ? "warning" : "info",
	);
}

/** 写页失败的唯一提示；提交失败时接线层用它报错。 */
export function notifyWriteFailure(
	ctx: ExtensionContext,
	error: unknown,
): void {
	ctx.ui.notify(
		`pi-download-more-ram: failed to write a page: ${messageOf(error)}`,
		"error",
	);
}
