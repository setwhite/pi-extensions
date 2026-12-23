/** 压缩的纯决策：水位线、切点与跳过/放行。入参出参都是普通值。 */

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
	/** 切点：entries[cutIndex] 是热区首条。 */
	readonly cutIndex: number;
	readonly firstKeptEntryId: string;
	readonly hotZone: readonly PlanEntry[];
	/** 热区原样保留的估算。 */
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
	/** 新摘要的 token 估算；压缩后总量要把它算进去。 */
	readonly summaryTokens: number;
	/** 手动 /compact 不看水位线，其余判定相同。 */
	readonly manual?: boolean;
	/** 预热已固定的热区起点，之后追加的消息不参与本次归档。 */
	readonly firstKeptEntryId?: string;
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

/** 预热切点：先留出不超过 hotZone.tokens 的最长后缀，冷区到切点为止。 */
export function coldCutIndex(
	entries: readonly PlanEntry[],
	hotZoneTokens: number,
	firstKeptEntryId?: string,
): number | undefined {
	const cuts = cutPoints(entries);
	if (firstKeptEntryId !== undefined) {
		const frozen = entries.findIndex((entry) => entry.id === firstKeptEntryId);
		return cuts.includes(frozen) ? frozen : undefined;
	}
	const last = cuts.at(-1);
	if (last === undefined) return undefined;

	// 从后往前扩展到预算内最早的安全切点。最后一段超预算时也不能拆开。
	let cut = last;
	let tokens = 0;
	let end = entries.length;
	for (const start of cuts.reverse()) {
		while (end > start) tokens += entries[--end]?.tokens ?? 0;
		if (tokens > hotZoneTokens) break;
		cut = start;
	}
	return cut;
}

/** 预热和提交共用切点。压缩后仍达水位线则跳过，不再收缩热区。 */
export function planCompaction(input: PlanInput): PlanResult {
	const watermark = effectiveWatermark(input.config, input.contextWindow);
	const history = historyTokens(input.entries, input.usageTokens);
	if (input.manual !== true && history < watermark) {
		return { kind: "below" };
	}

	const cutIndex = coldCutIndex(
		input.entries,
		input.config.hotZone.tokens,
		input.firstKeptEntryId,
	);
	if (cutIndex === undefined) return { kind: "skip", reason: "no-cut" };
	const first = input.entries[cutIndex];
	if (first === undefined) return { kind: "skip", reason: "no-cut" };
	const hotZone = input.entries.slice(cutIndex);
	const hotZoneTokens = hotZone.reduce(
		(total, entry) => total + entry.tokens,
		0,
	);
	if (input.summaryTokens + hotZoneTokens >= watermark) {
		return { kind: "skip", reason: "over-watermark" };
	}
	return {
		kind: "plan",
		plan: {
			watermark,
			historyTokens: history,
			cutIndex,
			firstKeptEntryId: first.id,
			hotZone,
			hotZoneTokens,
		},
	};
}
