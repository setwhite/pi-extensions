import type { Config } from "../config/index.ts";
import { settleHotZone } from "./offload.ts";
import type { CompactionPlan, HistoryEntry, PlanInput } from "./plan.ts";
import { effectiveWatermark, historyTokens } from "./watermark.ts";

/** 尾部最长后缀，token 合计不超过预算；最后一条自己超预算时也留下，热区不能为空。 */
function trailingTokenStart(
	entries: readonly HistoryEntry[],
	budget: number,
): number {
	let total = 0;
	for (let index = entries.length - 1; index >= 0; index -= 1) {
		const entry = entries[index];
		if (entry === undefined) break;
		if (total + entry.tokens > budget) {
			return total === 0 ? index : index + 1;
		}
		total += entry.tokens;
	}
	return 0;
}

/** 最后一轮之外再往前数到第 turns 轮的开头；轮数不够就从头开始。 */
function trailingTurnStart(
	entries: readonly HistoryEntry[],
	turns: number,
): number {
	let seen = 0;
	for (let index = entries.length - 1; index >= 0; index -= 1) {
		if (entries[index]?.turnStart !== true) continue;
		seen += 1;
		if (seen === turns) return index;
	}
	return 0;
}

/** 热区起点：两个预算各给一个起点，取更靠前（保留更多条目）的那个。 */
function hotZoneStart(
	entries: readonly HistoryEntry[],
	budget: Config["hotZone"],
): number {
	return Math.min(
		trailingTokenStart(entries, budget.minTokens),
		trailingTurnStart(entries, budget.minTurns),
	);
}

/**
 * 达线才出计划：切点之前的条目进摘要，切点之后的原样留着，越顶再收敛热区。
 * 切点落到首条说明热区装下整段历史，没有可归档的内容，返回 undefined。
 */
export function planCompaction(input: PlanInput): CompactionPlan | undefined {
	const { entries } = input;
	const watermark = effectiveWatermark(input.config, input.contextWindow);
	// 手动压缩不看水位线：把用量抬到线上，切点算法保持不变。
	const reported = input.manual
		? Math.max(input.usageTokens ?? watermark, watermark)
		: input.usageTokens;
	const tokens = historyTokens(entries, reported);
	if (tokens < watermark) return undefined;

	const from = hotZoneStart(entries, input.config.hotZone);
	const settle = settleHotZone(entries.slice(from), input.config.hotZone);
	const start = from + settle.dropped;
	if (start === 0) return undefined;

	const first = entries[start];
	if (first === undefined) return undefined;

	return {
		watermark,
		historyTokens: tokens,
		firstKeptEntryId: first.id,
		candidates: entries.slice(0, start),
		hotZone: entries.slice(start),
		edits: settle.edits,
		hotZoneTokens: settle.tokens,
	};
}
