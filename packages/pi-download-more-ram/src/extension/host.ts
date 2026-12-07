import type {
	ExtensionAPI,
	SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";

/**
 * 宿主面只保留本扩展真正调用的三件：事件、命令、用量记账。
 * 直接取 pi 1.8.0 的方法类型，签名漂移由 tsc 拦住，不在这里手写副本。
 */
export interface HostRegistrar {
	on: ExtensionAPI["on"];
	registerCommand: ExtensionAPI["registerCommand"];
	appendUsage: ExtensionAPI["appendUsage"];
}

/** 记账一条用量：与 pi 的 UsageRecord 同形。 */
export type UsageRecord = Parameters<ExtensionAPI["appendUsage"]>[0];
export type ModelUsage = NonNullable<UsageRecord["usage"]>;

/** session_before_compact 允许返回的 compaction：tokensBefore 由 pi 的 preparation 提供。 */
export type CompactResult = NonNullable<
	SessionBeforeCompactResult["compaction"]
>;

/** 边界 draft 只留本扩展会写出的两种，形状与 pi 的 SessionBoundaryDraft 逐字段一致。 */
export interface ContextEditDraft {
	type: "context_edit";
	targetId: string;
	replacement: { content: { type: "text"; text: string }[] } | null;
}

export interface CompactionBoundaryDraft {
	type: "compaction";
	summary: string;
	firstKeptEntryId: string | null;
	details?: unknown;
}

export type BoundaryDraft = ContextEditDraft | CompactionBoundaryDraft;
