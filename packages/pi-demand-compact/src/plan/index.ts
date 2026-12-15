/** 压缩的纯决策：水位线、切点、热区卸载项与跳过/放行。入参出参都是普通值。 */

import type { Config } from "../config/index.ts";

export type PlanEntryKind = "user" | "assistant" | "toolResult" | "other";

/** 一条分支条目的压缩视图；toolCallIds 只对 assistant 有意义。 */
export type PlanEntry = {
	readonly id: string;
	readonly kind: PlanEntryKind;
	readonly tokens: number;
	readonly toolCallIds?: readonly string[];
	readonly toolCallId?: string;
	/** 已经被 context_edit 换过一次，绝不再换。 */
	readonly offloaded?: boolean;
	/** 可卸载的大工具输入估算 token（仅 assistant 有意义）。 */
	readonly inputOffloadTokens?: number;
	/** 在 tools.excludeTools 白名单内的工具结果，跳过卸载。 */
	readonly toolExcluded?: boolean;
};

export type OffloadEdit = {
	readonly entryId: string;
	readonly tokens: number;
	readonly direction?: "input" | "output";
};

export type ToolOffloadPlan = {
	readonly watermark: number;
	readonly historyTokens: number;
	readonly cutIndex: number;
	readonly edits: readonly OffloadEdit[];
	readonly freedTokens: number;
	readonly afterTokens: number;
};

export type ToolOffloadInput = {
	readonly config: Config;
	readonly entries: readonly PlanEntry[];
	readonly contextWindow: number;
	readonly usageTokens: number | null;
	readonly pointerTokens?: number;
};

export type CompactionPlan = {
	readonly watermark: number;
	readonly historyTokens: number;
	/** 切点：entries[cutIndex] 是热区首条。 */
	readonly cutIndex: number;
	readonly firstKeptEntryId: string;
	readonly hotZone: readonly PlanEntry[];
	readonly edits: readonly OffloadEdit[];
	/** 按指针大小替换之后的估算。 */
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
	/** 一条卸载指针的 token 估算，默认 64。 */
	readonly pointerTokens?: number;
	/** 手动 /compact 不看水位线，其余判定相同。 */
	readonly manual?: boolean;
	/** session_before_compact 写不了 context_edit 时传 false。 */
	readonly allowOffload?: boolean;
};

const DEFAULT_POINTER_TOKENS = 64;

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
): number | undefined {
	const candidates = hotZoneCandidates(entries, hotZoneTokens);
	return candidates?.cuts[candidates.start];
}

function hotZoneCandidates(
	entries: readonly PlanEntry[],
	hotZoneTokens: number,
) {
	const cuts = cutPoints(entries);
	if (cuts.length === 0) return undefined;
	const suffix = new Array<number>(entries.length + 1).fill(0);
	for (let index = entries.length - 1; index >= 0; index -= 1) {
		suffix[index] = (suffix[index + 1] ?? 0) + (entries[index]?.tokens ?? 0);
	}
	const firstFit = cuts.findIndex((cut) => (suffix[cut] ?? 0) <= hotZoneTokens);
	return { cuts, suffix, start: firstFit < 0 ? cuts.length - 1 : firstFit };
}

/** 热区里每一条超过阈值的工具结果都换一次；已经换过的不再进候选。 */
export function selectOffloads(
	hotZone: readonly PlanEntry[],
	maxToolResultTokens: number,
): OffloadEdit[] {
	const edits: OffloadEdit[] = [];
	for (const entry of hotZone) {
		if (entry.kind !== "toolResult") continue;
		if (entry.offloaded === true) continue;
		if (entry.toolExcluded === true) continue;
		if (entry.tokens <= maxToolResultTokens) continue;
		edits.push({ entryId: entry.id, tokens: entry.tokens });
	}
	return edits;
}

/** 一级降级有效最小净省：小窗口按有效水位线等比缩放，显式配置 ratio 时优先。 */
export function effectiveToolMinSavings(
	config: Config,
	watermark: number,
): number {
	if (config.tools.minSavingsRatio > 0) {
		return Math.floor(watermark * config.tools.minSavingsRatio);
	}
	const scale =
		config.watermark.tokens > 0
			? Math.min(1, watermark / config.watermark.tokens)
			: 1;
	return Math.floor(config.tools.minSavingsTokens * scale);
}

/** 一级降级有效降后上限：小窗口按有效水位线等比缩放，显式配置 ratio 时优先。 */
export function effectiveToolTarget(config: Config, watermark: number): number {
	if (config.tools.targetRatio > 0) {
		return Math.floor(watermark * config.tools.targetRatio);
	}
	const scale =
		config.watermark.tokens > 0
			? Math.min(1, watermark / config.watermark.tokens)
			: 1;
	return Math.floor(config.tools.targetTokens * scale);
}

/** 冷区里所有未卸载的大工具输出与大工具输入。 */
export function selectColdToolOffloads(
	coldZone: readonly PlanEntry[],
	config: Config,
): OffloadEdit[] {
	const edits: OffloadEdit[] = [];
	for (const entry of coldZone) {
		if (entry.offloaded === true) continue;
		if (
			entry.kind === "toolResult" &&
			entry.toolExcluded !== true &&
			entry.tokens > config.tools.maxOutputTokens
		) {
			edits.push({
				entryId: entry.id,
				tokens: entry.tokens,
				direction: "output",
			});
		} else if (
			entry.kind === "assistant" &&
			config.tools.editInputs &&
			(entry.inputOffloadTokens ?? 0) > config.tools.maxInputTokens
		) {
			edits.push({
				entryId: entry.id,
				tokens: entry.inputOffloadTokens ?? 0,
				direction: "input",
			});
		}
	}
	return edits;
}

/**
 * 一级降级纯决策：只把冷区大工具输入输出换成按需指针，不动对话。
 * 必须同时达到最小释放量且降后不超过目标线，否则返回 undefined 直接进二级。
 */
export function planToolOffload(
	input: ToolOffloadInput,
): ToolOffloadPlan | undefined {
	const { config, entries, contextWindow, usageTokens } = input;
	if (!config.tools.enabled) return undefined;
	const watermark = effectiveWatermark(config, contextWindow);
	const history = historyTokens(entries, usageTokens);
	if (history < watermark) return undefined;
	const cutIndex = coldCutIndex(entries, config.tools.hotZoneTokens);
	if (cutIndex === undefined) return undefined;

	const edits = selectColdToolOffloads(entries.slice(0, cutIndex), config);
	if (edits.length === 0) return undefined;
	const pointerTokens = input.pointerTokens ?? DEFAULT_POINTER_TOKENS;
	const freedTokens = edits.reduce(
		(total, edit) => total + Math.max(0, edit.tokens - pointerTokens),
		0,
	);
	const afterTokens = Math.max(0, history - freedTokens);
	const minSavings = effectiveToolMinSavings(config, watermark);
	const target = effectiveToolTarget(config, watermark);
	if (freedTokens < minSavings || afterTokens > target) return undefined;

	return {
		watermark,
		historyTokens: history,
		cutIndex,
		edits,
		freedTokens,
		afterTokens,
	};
}

/**
 * 先留出不超过 hotZone.tokens 的最长后缀；压缩后总量仍不低于水位线时，
 * 沿切点向前收热区，直到低于水位线。收到只剩最后一段仍不够就跳过。
 */
export function planCompaction(input: PlanInput): PlanResult {
	const watermark = effectiveWatermark(input.config, input.contextWindow);
	const history = historyTokens(input.entries, input.usageTokens);
	if (input.manual !== true && history < watermark) {
		return { kind: "below" };
	}

	const candidates = hotZoneCandidates(
		input.entries,
		input.config.hotZone.tokens,
	);
	if (candidates === undefined) return { kind: "skip", reason: "no-cut" };
	const { cuts, suffix, start } = candidates;
	const pointerTokens = input.pointerTokens ?? DEFAULT_POINTER_TOKENS;

	for (let index = start; index < cuts.length; index += 1) {
		const cutIndex = cuts[index];
		const first = cutIndex === undefined ? undefined : input.entries[cutIndex];
		if (cutIndex === undefined || first === undefined) continue;
		const hotZone = input.entries.slice(cutIndex);
		const edits =
			input.allowOffload === false
				? []
				: selectOffloads(hotZone, input.config.hotZone.maxToolResultTokens);
		const replaced = edits.reduce((total, edit) => total + edit.tokens, 0);
		const hotZoneTokens =
			(suffix[cutIndex] ?? 0) - replaced + edits.length * pointerTokens;
		if (input.summaryTokens + hotZoneTokens < watermark) {
			return {
				kind: "plan",
				plan: {
					watermark,
					historyTokens: history,
					cutIndex,
					firstKeptEntryId: first.id,
					hotZone,
					edits,
					hotZoneTokens,
				},
			};
		}
	}
	return { kind: "skip", reason: "over-watermark" };
}
