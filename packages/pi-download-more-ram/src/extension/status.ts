import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { STATUS_KEY } from "./types.ts";

export function setStatus(ctx: ExtensionContext, text: string): void {
	ctx.ui.setStatus?.(STATUS_KEY, text);
}

export function clearStatus(ctx: ExtensionContext): void {
	ctx.ui.setStatus?.(STATUS_KEY, undefined);
}
