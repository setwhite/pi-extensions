/** 压缩模块出口：规划、草稿、预热、取消。跨模块只从这里进。 */
export { planCompaction } from "./cut.ts";
export type { CompactionDraft, DraftEdit, DraftInput } from "./draft.ts";
export { buildDraft } from "./draft.ts";
export type {
	CompactionPlan,
	EntryRole,
	HistoryEntry,
	OffloadEdit,
	PlanInput,
} from "./plan.ts";
export type {
	PrewarmCoordinator,
	PrewarmDeps,
	PrewarmStart,
	PrewarmState,
	PrewarmTask,
	WarmSummary,
} from "./prewarm.ts";
export { createPrewarm } from "./prewarm.ts";
export { effectiveWatermark, historyTokens } from "./watermark.ts";
