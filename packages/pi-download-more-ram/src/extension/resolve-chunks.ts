import { type CacheTarget, writeSummaryCache } from "../cold-page/index.ts";
import type { SealedChunk } from "../compaction/index.ts";
import type {
	Complete,
	SummaryRecord,
	SummaryResult,
	TranscriptMessage,
} from "../summary/index.ts";
import { turnGroups } from "./archive.ts";
import { type BranchMessage, transcriptOf } from "./branch.ts";
import { chunkCacheKey, chunkCacheTarget, groupContent } from "./cache-key.ts";
import type { SessionScope } from "./scope.ts";

export interface CandidateChunk {
	key: string;
	cache: CacheTarget;
	messages: TranscriptMessage[];
}

export type ComputeOutcome =
	| { outcome: "ok" }
	| { outcome: "aborted" }
	| { outcome: "failed"; result: SummaryResult };

function packTailTurns(
	tail: readonly BranchMessage[],
	chunkMaxTokens: number,
): BranchMessage[][] {
	const groups: BranchMessage[][] = [];
	let current: BranchMessage[] = [];
	let tokens = 0;
	for (const turn of turnGroups(tail)) {
		const turnTokens = turn.reduce((sum, msg) => sum + msg.tokens, 0);
		if (current.length > 0 && tokens + turnTokens > chunkMaxTokens) {
			groups.push(current);
			current = [];
			tokens = 0;
		}
		current.push(...turn);
		tokens += turnTokens;
	}
	if (current.length > 0) groups.push(current);
	return groups;
}

/** 切点前全部待归档块：覆盖已封存块 + 超出封存末尾的尾段按 chunkMaxTokens 完整轮打包。 */
export async function buildCandidateChunks(
	scope: SessionScope,
	messages: readonly BranchMessage[],
	cutIndex: number,
	sealed: readonly SealedChunk[],
): Promise<CandidateChunk[]> {
	if (cutIndex <= 0) return [];
	const { agentDir, sessionId, config } = scope;
	const covered = sealed.filter((chunk) => chunk.endIndex <= cutIndex);
	const tailStart = covered.at(-1)?.endIndex ?? 0;
	const slices = covered.map((c) => messages.slice(c.startIndex, c.endIndex));
	if (tailStart < cutIndex) {
		const max = config.summarizer.chunkMaxTokens;
		slices.push(...packTailTurns(messages.slice(tailStart, cutIndex), max));
	}
	const built = await Promise.all(
		slices.map(async (slice): Promise<CandidateChunk | undefined> => {
			const first = slice[0];
			if (first === undefined) return undefined;
			const body = groupContent(slice);
			return {
				key: await chunkCacheKey(first.id, body),
				cache: chunkCacheTarget(agentDir, sessionId, first.id, body),
				messages: transcriptOf(slice),
			};
		}),
	);
	return built.filter((chunk): chunk is CandidateChunk => chunk !== undefined);
}

/** 并发查每块的内存就绪、在途 pending Promise 与磁盘 .summary.json 缓存。 */
export async function resolveCachedChunks(
	scope: SessionScope,
	chunks: readonly CandidateChunk[],
	signal: AbortSignal,
): Promise<{ records: (SummaryRecord | undefined)[]; missing: number[] }> {
	const records = await Promise.all(
		chunks.map((chunk) => scope.warm.waitFor(chunk.key, signal, chunk.cache)),
	);
	const missing = records.flatMap((r, i) => (r === undefined ? [i] : []));
	return { records, missing };
}

/** 仅对缺失块按 maxConcurrency 并发补算并写回 .summary.json，绝不重算已命中块。 */
export async function computeMissingChunks(input: {
	scope: SessionScope;
	chunks: readonly CandidateChunk[];
	missing: readonly number[];
	records: (SummaryRecord | undefined)[];
	manual: boolean;
	complete: Complete;
	signal: AbortSignal;
}): Promise<ComputeOutcome> {
	const { scope, chunks, missing, records, manual, complete, signal } = input;
	if (missing.length === 0) return { outcome: "ok" };
	const batch = new AbortController();
	const onAbort = () => batch.abort();
	signal.addEventListener("abort", onAbort, { once: true });
	let failure: SummaryResult | undefined;
	let aborted = false;
	let cursor = 0;
	const stop = () => aborted || failure !== undefined || batch.signal.aborted;
	const limit = Math.max(
		1,
		Math.min(missing.length, Math.floor(scope.config.prewarm.maxConcurrency)),
	);
	const worker = async (): Promise<void> => {
		while (cursor < missing.length && !stop()) {
			const idx = missing[cursor++];
			const chunk = idx === undefined ? undefined : chunks[idx];
			if (idx === undefined || chunk === undefined) return;
			const result = await scope.summarizer.summarize({
				side: "phase",
				messages: [...chunk.messages],
				complete,
				signal: batch.signal,
				...(manual ? { manual: true } : {}),
			});
			if (result.outcome !== "ok") {
				if (signal.aborted || result.outcome === "aborted") aborted = true;
				else failure ??= result;
				batch.abort();
				return;
			}
			records[idx] = result.record;
			if (!signal.aborted && !batch.signal.aborted) {
				await writeSummaryCache(chunk.cache, result.record);
			}
		}
	};
	try {
		await Promise.all(Array.from({ length: limit }, () => worker()));
		if (aborted || signal.aborted) return { outcome: "aborted" };
		if (failure !== undefined) return { outcome: "failed", result: failure };
		return { outcome: "ok" };
	} finally {
		signal.removeEventListener("abort", onAbort);
	}
}
