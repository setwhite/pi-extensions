import { type CacheTarget, contentFingerprint } from "../cold-page/index.ts";
import type { PrewarmTask } from "../compaction/index.ts";
import type { SummaryRecord } from "../summary/index.ts";
import { type BranchMessage, renderMessage } from "./branch.ts";

/** 把一组条目拼成确定性缓存正文，供预热与提交共享同一指纹输入。 */
export function groupContent(group: readonly BranchMessage[]): string {
	return group
		.map(renderMessage)
		.filter((body) => body !== "")
		.join("\n\n");
}

/** 封存块缓存主键：与磁盘文件名 chunk-<firstEntryId>-<fp>.summary.json 对齐。 */
export async function chunkCacheKey(
	firstEntryId: string,
	chunkBody: string,
): Promise<string> {
	return `chunk-${firstEntryId}-${await contentFingerprint(chunkBody)}`;
}

/** 封存块缓存目标：只写 .summary.json，不写 .md 原件。 */
export function chunkCacheTarget(
	agentDir: string,
	sessionId: string,
	firstEntryId: string,
	chunkBody: string,
): CacheTarget {
	return {
		agentDir,
		sessionId,
		kind: "chunk",
		id: firstEntryId,
		content: chunkBody,
	};
}

/** 无 focus Reduce 的确定性指纹输入：上代摘要 + 有序块主键列表。 */
function reduceCacheContent(
	previousSummary: string | undefined,
	chunkKeys: readonly string[],
): string {
	return `${previousSummary ?? ""}\n${chunkKeys.join("\n")}`;
}

/** 无 focus Reduce 缓存主键：与磁盘文件名 reduce-merged-<fp>.summary.json 对齐。 */
export async function reduceCacheKey(
	previousSummary: string | undefined,
	chunkKeys: readonly string[],
): Promise<string> {
	const content = reduceCacheContent(previousSummary, chunkKeys);
	return `reduce-merged-${await contentFingerprint(content)}`;
}

/** 无 focus Reduce 缓存目标：只写 reduce-merged-<fp>.summary.json。 */
export function reduceCacheTarget(
	agentDir: string,
	sessionId: string,
	previousSummary: string | undefined,
	chunkKeys: readonly string[],
): CacheTarget {
	return {
		agentDir,
		sessionId,
		kind: "reduce",
		id: "merged",
		content: reduceCacheContent(previousSummary, chunkKeys),
	};
}

/** 构造无 focus Reduce 预热任务：只在全部封存块就绪且需合流时创建。 */
export function buildReduceTask(
	agentDir: string,
	sessionId: string,
	key: string,
	chunkKeys: readonly string[],
	records: readonly SummaryRecord[],
	previousSummary?: string,
): PrewarmTask {
	return {
		key,
		side: "phase",
		tokens: 0,
		messages: [],
		cache: reduceCacheTarget(agentDir, sessionId, previousSummary, chunkKeys),
		reduce:
			previousSummary === undefined
				? { records }
				: { records, previousSummary },
	};
}

/** 热区超大工具输出缓存主键：与磁盘文件名 tool-<entryId>-<fp>.summary.json 对齐。 */
export async function toolCacheKey(
	entryId: string,
	body: string,
): Promise<string> {
	return `tool-${entryId}-${await contentFingerprint(body)}`;
}

/** 热区超大工具输出缓存目标：只写 tool-<entryId>-<fp>.summary.json。 */
export function toolCacheTarget(
	agentDir: string,
	sessionId: string,
	entryId: string,
	body: string,
): CacheTarget {
	return {
		agentDir,
		sessionId,
		kind: "tool",
		id: entryId,
		content: body,
	};
}
