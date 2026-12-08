import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { historyTokens } from "../compaction/index.ts";
import { historyOf, readBranch } from "./branch.ts";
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

/** 用量与它是不是估算值：宿主的 tokens 为 null 时（压缩刚结束）按条目估。 */
export interface UsedTokens {
	tokens: number;
	estimated: boolean;
}

/**
 * 规划与 /ram-status 共用的唯一算法：宿主报了用量就用它，没报就按条目估算。
 * 窗口与用量都从同一次 lineOf 的读数里取，两处各算一套会让状态行与水位判定对不上。
 */
export function usedTokens(ctx: ExtensionContext, line: LineState): UsedTokens {
	if (line.usageTokens !== null) {
		return { tokens: line.usageTokens, estimated: false };
	}
	const entries = historyOf(
		readBranch(ctx.sessionManager.getBranch()).messages,
	);
	return { tokens: historyTokens(entries, null), estimated: true };
}
