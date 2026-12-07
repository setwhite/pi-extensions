import type { Config } from "../config/index.ts";
import type { HistoryEntry } from "./plan.ts";

/** 生效水位线：窗口装不下配置的线时按窗口算，负值按 0 处理，不抛错。 */
export function effectiveWatermark(
	config: Config,
	contextWindow: number,
): number {
	return Math.max(
		0,
		Math.min(
			config.watermark.tokens,
			contextWindow - config.watermark.smallWindowReserveTokens,
		),
	);
}

/** 历史总量：有宿主用量就用它，null 时按条目估算兜底。 */
export function historyTokens(
	entries: readonly HistoryEntry[],
	usageTokens: number | null,
): number {
	if (usageTokens !== null) return usageTokens;
	return entries.reduce((total, entry) => total + entry.tokens, 0);
}
