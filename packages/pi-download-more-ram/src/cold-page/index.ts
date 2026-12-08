/** 冷页模块出口：落盘、读回、清理与指纹。跨模块只从这里进。 */
export { readSummaryCache, writeSummaryCache } from "./cache.ts";
export { contentFingerprint } from "./fingerprint.ts";
export type {
	ArchivedPage,
	CacheTarget,
	PageKind,
	PageTarget,
} from "./page.ts";
export { sessionPagesDirectory } from "./paths.ts";
export { pruneColdPages } from "./prune.ts";
export { readPage, writePage } from "./store.ts";
