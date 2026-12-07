import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Binding } from "./scope.ts";

/** 现读一次水位判定要的两项：宿主报的窗口与用量。 */
export interface LineState {
	contextWindow: number;
	usageTokens: number | null;
}

/**
 * 窗口优先用宿主给的；宿主没报窗口时按「配置水位线 + 预留」兜底，
 * 此时生效水位线正好等于 watermark.tokens。
 */
export function lineOf(binding: Binding, ctx: ExtensionContext): LineState {
	const usage = ctx.getContextUsage();
	const config = binding.scope?.config;
	const contextWindow =
		usage?.contextWindow ??
		(config === undefined
			? 0
			: config.watermark.tokens + config.watermark.smallWindowReserveTokens);
	return { contextWindow, usageTokens: usage?.tokens ?? null };
}
