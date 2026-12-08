import type { Config } from "../config/index.ts";
import type { HistoryEntry, OffloadEdit } from "./plan.ts";

/** 替换后每条大工具输出的占位估计：一句摘要加一行本地路径。 */
const NOTE_TOKENS = 64;

/** 热区收敛的结果：缩掉的条目数、留下来的替换、收敛后的 token 合计。 */
export interface HotZoneSettle {
	/** 从热区头部整轮丢掉的条目数；没缩轮时为 0。 */
	dropped: number;
	edits: readonly OffloadEdit[];
	tokens: number;
}

function hotZoneTokens(
	entries: readonly HistoryEntry[],
	edits: readonly OffloadEdit[],
): number {
	const replaced = new Set(edits.map((edit) => edit.entryId));
	return entries.reduce(
		(total, entry) =>
			total + (replaced.has(entry.id) ? NOTE_TOKENS : entry.tokens),
		0,
	);
}

/** 挑超大工具输出：从最近一条往前挑，改得越靠前，失效的缓存前缀越长。 */
function pickOffloads(
	hotZone: readonly HistoryEntry[],
	budget: Config["hotZone"],
): OffloadEdit[] {
	const edits: OffloadEdit[] = [];
	let tokens = hotZoneTokens(hotZone, edits);
	for (let index = hotZone.length - 1; index >= 0; index -= 1) {
		if (tokens <= budget.maxTokens) break;
		const entry = hotZone[index];
		if (entry === undefined) continue;
		if (entry.role !== "tool") continue;
		if (entry.tokens < budget.toolOutputOffloadTokens) continue;
		edits.push({ entryId: entry.id, tokens: entry.tokens });
		tokens -= entry.tokens - NOTE_TOKENS;
	}
	return edits;
}

/** 热区里下一轮的开头；找不到说明只剩最后 1 轮。 */
function nextTurnStart(
	entries: readonly HistoryEntry[],
	from: number,
): number | undefined {
	for (let index = from + 1; index < entries.length; index += 1) {
		if (entries[index]?.turnStart === true) return index;
	}
	return undefined;
}

/**
 * 替换完仍越顶才收缩：只在完整轮边界整轮丢弃，绝不切碎单轮。
 * 找不到下一轮起点时立即停手，热区至少保留完整 1 轮。
 */
function shrinkToCeiling(
	hotZone: readonly HistoryEntry[],
	edits: readonly OffloadEdit[],
	maxTokens: number,
): number {
	let dropped = 0;
	let tokens = hotZoneTokens(hotZone, edits);
	while (tokens > maxTokens) {
		const next = nextTurnStart(hotZone, dropped);
		if (next === undefined) break;
		dropped = next;
		tokens = hotZoneTokens(hotZone.slice(dropped), edits);
	}
	return dropped;
}

/**
 * 把一段热区收敛到硬天花板以下：allowContextEdits 为真时先挑超大工具输出做
 * context_edit 替换，仍越顶再整轮收缩；为假时直接整轮收缩，不产任何卸载项。
 * 已缩掉的条目上的替换要作废，否则该 edit 落在切点之前会被宿主静默丢掉。
 */
export function settleHotZone(
	hotZone: readonly HistoryEntry[],
	budget: Config["hotZone"],
	allowContextEdits = true,
): HotZoneSettle {
	const edits = allowContextEdits ? pickOffloads(hotZone, budget) : [];
	const dropped = shrinkToCeiling(hotZone, edits, budget.maxTokens);
	const kept = hotZone.slice(dropped);
	const survivors = edits.filter((edit) =>
		kept.some((entry) => entry.id === edit.entryId),
	);
	return { dropped, edits: survivors, tokens: hotZoneTokens(kept, survivors) };
}
