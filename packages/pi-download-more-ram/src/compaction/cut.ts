import type { Config } from "../config/index.ts";
import { settleHotZone } from "./offload.ts";
import {
	type CompactionPlan,
	groupTurns,
	type HistoryEntry,
	type PlanInput,
	type TurnSpan,
} from "./plan.ts";
import { effectiveWatermark, historyTokens } from "./watermark.ts";

/** 尾部最长完整轮后缀，token 合计不超过预算；最后一轮自己超预算时也留下，热区至少留 1 轮。 */
function trailingTokenTurn(turns: readonly TurnSpan[], budget: number): number {
	let total = 0;
	for (let index = turns.length - 1; index >= 0; index -= 1) {
		const turn = turns[index];
		if (turn === undefined) break;
		if (total + turn.tokens > budget) {
			return total === 0 ? index : index + 1;
		}
		total += turn.tokens;
	}
	return 0;
}

/** 尾部最近 minTurns 轮的起点轮下标；轮数不够就从第 0 轮开始，至少留 1 轮。 */
function trailingTurn(turns: readonly TurnSpan[], minTurns: number): number {
	const keep = Math.max(1, minTurns);
	return Math.max(0, turns.length - keep);
}

/** 热区起点轮下标：两个预算各给一个起点，取更靠前（保留更多整轮）的那个。 */
function hotZoneTurn(
	turns: readonly TurnSpan[],
	budget: Config["hotZone"],
): number {
	return Math.min(
		trailingTokenTurn(turns, budget.minTokens),
		trailingTurn(turns, budget.minTurns),
	);
}

/** 热区首条条目下标：与 planCompaction 共用同一轮次划分与双预算公式（SSOT）。 */
export function hotZoneStartIndex(
	entries: readonly HistoryEntry[],
	budget: Config["hotZone"],
): number {
	const turns = groupTurns(entries);
	if (turns.length === 0) return 0;
	return turns[hotZoneTurn(turns, budget)]?.start ?? 0;
}

/**
 * 自动模式下的封存块对齐：若 sealedEndIndex 落在热区之前（含热区起点）的轮首，
 * 且从该处到末尾（未封存零头 + 热区）的 token 总和不超过硬天花板，则直接对齐到此处。
 */
function alignedSealedTurn(
	turns: readonly TurnSpan[],
	baseTurn: number,
	sealedEndIndex: number | undefined,
	maxTokens: number,
): { start: number; tokens: number } | undefined {
	if (sealedEndIndex === undefined) return undefined;
	const turnIndex = turns.findIndex((turn) => turn.start === sealedEndIndex);
	if (turnIndex <= 0 || turnIndex > baseTurn) return undefined;
	let tailTokens = 0;
	for (let index = turnIndex; index < turns.length; index += 1) {
		tailTokens += turns[index]?.tokens ?? 0;
	}
	return tailTokens <= maxTokens
		? { start: sealedEndIndex, tokens: tailTokens }
		: undefined;
}

/**
 * 达线才出计划：切点与硬天花板缩轮严格落在轮首，绝不切碎单轮，热区至少留 1 轮。
 * 切点落到首条且没有任何热区卸载项时，说明没有可归档/可改写内容，返回 undefined。
 */
export function planCompaction(input: PlanInput): CompactionPlan | undefined {
	const { entries } = input;
	const watermark = effectiveWatermark(input.config, input.contextWindow);
	const reported = input.manual
		? Math.max(input.usageTokens ?? watermark, watermark)
		: input.usageTokens;
	const tokens = historyTokens(entries, reported);
	if (tokens < watermark) return undefined;

	const turns = groupTurns(entries);
	if (turns.length === 0) return undefined;

	const baseTurn = hotZoneTurn(turns, input.config.hotZone);
	const aligned = input.manual
		? undefined
		: alignedSealedTurn(
				turns,
				baseTurn,
				input.sealedEndIndex,
				input.config.hotZone.maxTokens,
			);
	if (aligned !== undefined) {
		const first = entries[aligned.start];
		if (first === undefined) return undefined;
		return {
			watermark,
			historyTokens: tokens,
			firstKeptEntryId: first.id,
			candidates: entries.slice(0, aligned.start),
			hotZone: entries.slice(aligned.start),
			edits: [],
			hotZoneTokens: aligned.tokens,
		};
	}

	const from = turns[baseTurn]?.start ?? 0;
	const allowContextEdits = input.allowContextEdits ?? true;
	const settled = settleHotZone(
		entries.slice(from),
		input.config.hotZone,
		allowContextEdits,
	);
	const start = from + settled.dropped;
	if (start === 0 && settled.edits.length === 0) return undefined;

	const first = entries[start];
	if (first === undefined) return undefined;

	return {
		watermark,
		historyTokens: tokens,
		firstKeptEntryId: first.id,
		candidates: entries.slice(0, start),
		hotZone: entries.slice(start),
		edits: settled.edits,
		hotZoneTokens: settled.tokens,
	};
}
