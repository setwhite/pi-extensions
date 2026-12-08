import { readSummaryCache, writeSummaryCache } from "../cold-page/index.ts";
import {
	createPrewarm,
	hotZoneStartIndex,
	type PrewarmCoordinator,
	type PrewarmTask,
	partitionSealedChunks,
} from "../compaction/index.ts";
import type { Config } from "../config/index.ts";
import { type Summarizer, unconfiguredReminder } from "../summary/index.ts";
import {
	type BranchProjection,
	historyOf,
	renderMessage,
	transcriptOf,
} from "./branch.ts";
import {
	chunkCacheKey,
	chunkCacheTarget,
	groupContent,
	reduceCacheKey,
	toolCacheKey,
	toolCacheTarget,
} from "./cache-key.ts";
import { reasonOfResult } from "./reason.ts";

/** 一轮 turn_end 的预热计划：全部封存块 Map 任务、热区大工具任务与可选 Reduce 键。 */
export interface PrewarmPlan {
	chunks: PrewarmTask[];
	tools: PrewarmTask[];
	chunkKeys: string[];
	previousSummary?: string;
	reduceKey?: string;
}

/** 预热协调器：产物只写 `.summary.json` 缓存；准入未放行时零落盘。 */
export function createWarmCoordinator(
	config: Config,
	summarizer: Summarizer,
): PrewarmCoordinator {
	return createPrewarm({
		config,
		summarize: async (task, signal) => {
			const gate = summarizer.admit(task.side, false);
			if (gate === "unconfigured") {
				throw new Error(unconfiguredReminder(task.side));
			}
			if (gate !== "allow") throw new Error(`prewarm ${gate}`);
			const { reduce } = task;
			const result = reduce
				? await summarizer.reduce({
						records: reduce.records,
						...(reduce.previousSummary === undefined
							? {}
							: { previousSummary: reduce.previousSummary }),
						signal,
					})
				: await summarizer.summarize({
						side: task.side,
						messages: [...task.messages],
						signal,
					});
			if (result.outcome !== "ok") throw new Error(reasonOfResult(result));
			if (
				reduce !== undefined &&
				config.summarizer.phaseMode === "llm" &&
				result.source === "programmatic"
			) {
				throw new Error(result.health.lastError ?? "reduce fallback");
			}
			return result.record;
		},
		readCache: readSummaryCache,
		writeCache: async (cache, record) => {
			await writeSummaryCache(cache, record);
		},
	});
}

/** 滚动预热规划：热区前全部封存块 + 热区大工具输出 + 可选无 focus Reduce 键。 */
export async function planPrewarm(
	config: Config,
	agentDir: string,
	sessionId: string,
	branch: BranchProjection,
): Promise<PrewarmPlan> {
	const entries = historyOf(branch.messages);
	const hotStart = hotZoneStartIndex(entries, config.hotZone);
	const sealed = partitionSealedChunks(entries, hotStart, config);

	const chunks = await Promise.all(
		sealed.map(async (chunk): Promise<PrewarmTask> => {
			const slice = branch.messages.slice(chunk.startIndex, chunk.endIndex);
			const body = groupContent(slice);
			return {
				key: await chunkCacheKey(chunk.firstEntryId, body),
				side: "phase",
				tokens: chunk.tokens,
				messages: transcriptOf(slice),
				cache: chunkCacheTarget(agentDir, sessionId, chunk.firstEntryId, body),
				sealed: true,
			};
		}),
	);
	const tools = await Promise.all(
		branch.messages
			.slice(hotStart)
			.filter(
				(msg) =>
					msg.role === "tool" && msg.tokens >= config.prewarm.bigToolTokens,
			)
			.map(async (msg): Promise<PrewarmTask> => {
				const body = renderMessage(msg);
				return {
					key: await toolCacheKey(msg.id, body),
					side: "tool",
					tokens: msg.tokens,
					messages: transcriptOf([msg]),
					cache: toolCacheTarget(agentDir, sessionId, msg.id, body),
				};
			}),
	);

	const chunkKeys = chunks.map((task) => task.key);
	const prev = branch.previousSummary;
	const hasPrev = (prev?.trim() ?? "") !== "";
	const needsReduce = chunks.length >= 2 || (chunks.length >= 1 && hasPrev);
	const reduceKey = needsReduce
		? await reduceCacheKey(prev, chunkKeys)
		: undefined;
	return {
		chunks,
		tools,
		chunkKeys,
		...(hasPrev ? { previousSummary: prev } : {}),
		...(reduceKey === undefined ? {} : { reduceKey }),
	};
}
