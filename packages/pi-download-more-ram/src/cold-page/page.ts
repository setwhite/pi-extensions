/** 一份冷页的定位：目录由调用方注入，指纹由内容算出，冷页核不碰环境变量与时钟。 */
export interface PageTarget {
	agentDir: string;
	sessionId: string;
	entryId: string;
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

/** 预热缓存的字段由 summary 与 compaction 决定，冷页只保证它是个 JSON 对象。 */
export type SummaryRecord = Record<string, unknown>;
