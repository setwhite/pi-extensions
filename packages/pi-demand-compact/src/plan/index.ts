/** 压缩的纯决策：水位线、触发阈值、切点、热区与跳过判定。 */

import type { Config } from "../config/index.ts";

export type PlanEntryKind = "user" | "assistant" | "toolResult" | "other";

/** 一条分支条目的压缩视图；toolCallIds 只对 assistant 有意义。 */
export type PlanEntry = {
	readonly id: string;
	readonly kind: PlanEntryKind;
	readonly tokens: number;
	readonly toolCallIds?: readonly string[];
	readonly toolCallId?: string;
};

export type CompactionPlan = {
	readonly watermark: number;
	readonly historyTokens: number;
	/** 切点：entries[cutIndex] 是热区首条；等于长度表示热区为空。 */
	readonly cutIndex: number;
	/** 热区为空时为 null，按 Pi 的 retain-none 语义处理。 */
	readonly firstKeptEntryId: string | null;
	readonly hotZone: readonly PlanEntry[];
	readonly hotZoneTokens: number;
};

export type PlanResult =
	| { readonly kind: "below" }
	| { readonly kind: "plan"; readonly plan: CompactionPlan }
	| {
			readonly kind: "skip";
			readonly reason: "no-cut" | "over-watermark";
	  };

export type PlanInput = {
	readonly config: Config;
	readonly entries: readonly PlanEntry[];
	readonly contextWindow: number;
	readonly usageTokens: number | null;
	/** 系统提示与工具定义等压缩后仍保留的固定上下文。 */
	readonly fixedTokens: number;
	/** 新摘要的 token 估算；压缩后总量要把它算进去。 */
	readonly summaryTokens: number;
	/** 手动 /compact 不看水位线，其余判定相同。 */
	readonly manual?: boolean;
	/** 触发点冻结的冷区条数；提交时用它决定热区起点。 */
	readonly cutIndex?: number;
};

export function effectiveWatermark(
	config: Config,
	contextWindow: number,
): number {
	return Math.max(
		0,
		Math.min(
			config.watermark.tokens,
			contextWindow - config.watermark.reserveTokens,
		),
	);
}

/** 后台触发线：到水位线减热区就开始压缩。 */
export function triggerThreshold(
	config: Config,
	contextWindow: number,
): number {
	const watermark = effectiveWatermark(config, contextWindow);
	return Math.max(0, watermark - config.hotZone.tokens);
}

export function historyTokens(
	entries: readonly PlanEntry[],
	usageTokens: number | null,
): number {
	if (usageTokens !== null) return usageTokens;
	return entries.reduce((total, entry) => total + entry.tokens, 0);
}

export function reachedWatermark(
	config: Config,
	contextWindow: number,
	tokens: number,
): boolean {
	return tokens >= effectiveWatermark(config, contextWindow);
}

/**
 * 切点候选：一条完整回复的全部工具调用都已返回，或是一条不带工具调用的
 * assistant。末尾不算候选，否则热区为空。
 */
export function cutPoints(entries: readonly PlanEntry[]): number[] {
	const cuts: number[] = [];
	const pending = new Set<string>();
	for (let index = 0; index < entries.length; index += 1) {
		const entry = entries[index];
		if (entry === undefined) continue;
		if (entry.kind === "assistant") {
			for (const id of entry.toolCallIds ?? []) pending.add(id);
			if (pending.size === 0) cuts.push(index + 1);
		} else if (entry.kind === "toolResult") {
			if (entry.toolCallId !== undefined) pending.delete(entry.toolCallId);
			if (pending.size === 0) cuts.push(index + 1);
		}
	}
	return cuts.filter((cut) => cut < entries.length);
}

/**
 * 触发点的冷区条数。正常从水位线减热区触发时，此刻之前的消息全部做成冷页，
 * 之后新增的消息就是热区。若单轮直接跨过两条线，尝试保留最后一个完整轮次；
 * 该轮次超过热区上限就一起算进冷页，热区为空。
 */
export function triggerCutIndex(
	entries: readonly PlanEntry[],
	config: Config,
	contextWindow: number,
	history: number,
): number {
	if (history < effectiveWatermark(config, contextWindow)) {
		return entries.length;
	}
	let start = 0;
	for (let index = entries.length - 1; index >= 0; index -= 1) {
		if (entries[index]?.kind === "user") {
			start = index;
			break;
		}
	}
	const tokens = entries
		.slice(start)
		.reduce((total, entry) => total + entry.tokens, 0);
	return tokens > 0 && tokens <= config.hotZone.tokens ? start : entries.length;
}

function safeCut(cutIndex: number, entries: readonly PlanEntry[]): boolean {
	if (cutIndex < 0 || cutIndex > entries.length) return false;
	if (cutIndex === entries.length || cutIndex === 0) return true;
	if (entries[cutIndex]?.kind === "user") return true;
	return cutPoints(entries).includes(cutIndex);
}

/** 提交判定：切点安全、摘要加热区仍低于水位线。 */
export function planCompaction(input: PlanInput): PlanResult {
	const watermark = effectiveWatermark(input.config, input.contextWindow);
	const history = historyTokens(input.entries, input.usageTokens);
	if (input.manual !== true && history < watermark) {
		return { kind: "below" };
	}
	const cutIndex =
		input.cutIndex ??
		triggerCutIndex(input.entries, input.config, input.contextWindow, history);
	if (!safeCut(cutIndex, input.entries)) {
		return { kind: "skip", reason: "no-cut" };
	}
	const hotZone = input.entries.slice(cutIndex);
	const hotZoneTokens = hotZone.reduce(
		(total, entry) => total + entry.tokens,
		0,
	);
	if (input.fixedTokens + input.summaryTokens + hotZoneTokens >= watermark) {
		return { kind: "skip", reason: "over-watermark" };
	}
	const first = input.entries[cutIndex];
	return {
		kind: "plan",
		plan: {
			watermark,
			historyTokens: history,
			cutIndex,
			firstKeptEntryId: first?.id ?? null,
			hotZone,
			hotZoneTokens,
		},
	};
}
