import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { messageOf } from "./text.ts";
import { STATUS_KEY } from "./types.ts";

export function setStatus(ctx: ExtensionContext, text: string): void {
	ctx.ui.setStatus?.(STATUS_KEY, text);
}

export function clearStatus(ctx: ExtensionContext): void {
	ctx.ui.setStatus?.(STATUS_KEY, undefined);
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
