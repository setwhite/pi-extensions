/**
 * compaction 纯核的输入与输出形状。核不认宿主类型：条目、token 与轮次起点
 * 全部由壳估好传进来，核只做算术。
 */
import type { Config } from "../config/index.ts";

/** 条目在压缩眼里只有三种角色，其余宿主条目类型按 other 处理，不参与替换。 */
export type EntryRole = "user" | "assistant" | "tool" | "other";

/** 一条历史条目；turnStart 由壳判定，核不猜哪个事件开启新一轮。 */
export interface HistoryEntry {
	id: string;
	role: EntryRole;
	tokens: number;
	turnStart: boolean;
}

/** 热区里被 context_edit 换掉的条目；同一条目最多出现一次。 */
export interface OffloadEdit {
	entryId: string;
	/** 被替换掉的 token 数，用来核对硬天花板。 */
	tokens: number;
}

export interface PlanInput {
	config: Config;
	entries: readonly HistoryEntry[];
	/** 宿主给的上下文窗口；小窗口时生效水位线按它算。 */
	contextWindow: number;
	/** 宿主报告的使用量；null 表示还没有助手用量，改用条目估算。 */
	usageTokens: number | null;
	/** 用户手动 /compact：不看水位线，切点算法不变。 */
	manual?: boolean;
}

/** 一份压缩计划：切点、摘要候选、热区与热区里要替换掉的条目。 */
export interface CompactionPlan {
	/** 生效水位线，历史总量越过它才有计划。 */
	watermark: number;
	/** 历史总量：有宿主用量就用它，没有按条目估算。 */
	historyTokens: number;
	/** 切点：该条目与它之后的条目原样留在热区。 */
	firstKeptEntryId: string;
	/** 切点之前的条目，全进摘要。 */
	candidates: readonly HistoryEntry[];
	/** 切点之后的条目，原样留在窗口。 */
	hotZone: readonly HistoryEntry[];
	/** 热区里要换成摘要加本地路径的条目。 */
	edits: readonly OffloadEdit[];
	/**
	 * 替换与收缩之后的热区 token 估算，正常不超过 hotZone.maxTokens。
	 * 只剩最后一条且这条自己就超顶时保留原样：热区不能缩到空。
	 */
	hotZoneTokens: number;
}
