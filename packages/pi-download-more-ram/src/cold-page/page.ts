/** 冷页原件的两种身份：一轮对话、热区里被换出的单条条目。 */
export type PageKind = "turn" | "entry";

/** 摘要缓存的三种身份：封存块 Map、合流 Reduce、超大工具输出。只写 .summary.json。 */
export type CacheKind = "chunk" | "reduce" | "tool";

/**
 * 一份落盘冷页的身份：写盘时定，摘要只是它的投影。
 * kind 进文件名，同一个 entryId 不会再有两种语义。
 */
export interface ArchivedPage {
	path: string;
	kind: PageKind;
	topic: string;
	entryIds: string[];
	tokens: number;
}

/** 一份冷页的定位：目录由调用方注入，指纹由内容算出，冷页核不碰环境变量与时钟。 */
export interface PageTarget {
	agentDir: string;
	sessionId: string;
	kind: PageKind;
	entryId: string;
	content: string;
}

/** 一份摘要缓存的定位：同目录存放，只写 `<kind>-<id>-<fingerprint>.summary.json`，不写 `.md`。 */
export interface CacheTarget {
	agentDir: string;
	sessionId: string;
	kind: CacheKind;
	id: string;
	content: string;
}

/** 一份冷页落盘后的两份文件：原件在前，预热缓存与它同目录同前缀。 */
export interface PageFiles {
	directory: string;
	page: string;
	summary: string;
}

/** 磁盘上的一份冷页文件与它的修改时间，惰性清理据此判定过期。 */
export interface StoredFile {
	path: string;
	mtimeMs: number;
}
