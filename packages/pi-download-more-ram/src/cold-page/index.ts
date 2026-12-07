/** 冷页模块出口：落盘、读回、清理与指纹。跨模块只从这里进。 */
export { readSummary, writeSummary } from "./cache.ts";
export { contentFingerprint } from "./fingerprint.ts";
export type {
	PageFiles,
	PageTarget,
	StoredFile,
	SummaryRecord,
} from "./page.ts";
export type { PruneOptions } from "./prune.ts";
export { pruneColdPages } from "./prune.ts";
export { readPage, writePage } from "./store.ts";
