/** 压缩模块出口：规划、封存块、草稿、预热与水位。跨模块只从这里进，没有外部调用方的类型不在这里露面。 */
export type { SealedChunk } from "./chunk.ts";
export { partitionSealedChunks } from "./chunk.ts";
export { hotZoneStartIndex, planCompaction } from "./cut.ts";
export type { CompactionDraft, PageIndex } from "./draft.ts";
export { buildDraft } from "./draft.ts";
export type { CompactionPlan, EntryRole, HistoryEntry } from "./plan.ts";
export { PAGE_POINTER_LIMIT } from "./pointer.ts";
export { createPrewarm } from "./prewarm.ts";
export type { PrewarmCoordinator, PrewarmTask } from "./task.ts";
export {
	effectiveWatermark,
	historyTokens,
	reachedWatermark,
} from "./watermark.ts";
