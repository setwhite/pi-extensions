/** 摘要模块出口：生成摘要、合流摘要与查询健康状态。跨模块只从这里进。 */
export type {
	Complete,
	CompletionRequest,
	HealthState,
	Summarizer,
	SummaryRecord,
	SummaryResult,
	SummarySide,
	TranscriptMessage,
} from "./contract.ts";
export { createSummarizer } from "./engine.ts";
export { reasonOf } from "./failure.ts";
export { renderSummary } from "./merge.ts";
export {
	cleanTopic,
	parseStoredRecord,
	unconfiguredReminder,
} from "./record.ts";
export { canShortcutReduce, reduceSummaries } from "./reduce.ts";
