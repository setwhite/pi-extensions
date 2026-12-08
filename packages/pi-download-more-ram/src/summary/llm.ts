import type { Config } from "../config/index.ts";
import { chunkMessages } from "./chunk.ts";
import { type ChainResult, completeWithFallback } from "./complete.ts";
import type { Complete, TranscriptMessage } from "./contract.ts";
import {
	CHUNK_LIMITS,
	type ModelReply,
	parseCompletion,
	pointerShape,
	summaryPrompt,
} from "./prompt.ts";

export interface LlmInput {
	config: Config;
	messages: readonly TranscriptMessage[];
	complete: Complete;
	maxConcurrency?: number;
	signal?: AbortSignal;
}

/** 回退链的结果：成功带每块的模型回复，失败带最后一次的真实原因。 */
export type LlmResult =
	| { outcome: "ok"; replies: ModelReply[] }
	| { outcome: "aborted" }
	| { outcome: "failed"; tried: string[]; error: string };

/** 纯 TS 有界并发执行器：严格保留输入顺序，命中停止条件后不再拉起后续任务。 */
async function mapWithConcurrency<T, R>(
	items: readonly T[],
	maxConcurrency: number,
	run: (item: T, index: number) => Promise<R>,
	shouldStop?: () => boolean,
): Promise<(R | undefined)[]> {
	const results = new Array<R | undefined>(items.length);
	if (items.length === 0) return results;
	const limit = Math.max(1, Math.min(items.length, Math.floor(maxConcurrency)));
	let cursor = 0;

	const worker = async (): Promise<void> => {
		while (cursor < items.length) {
			if (shouldStop?.()) return;
			const index = cursor;
			cursor += 1;
			results[index] = await run(items[index] as T, index);
		}
	};

	await Promise.all(Array.from({ length: limit }, () => worker()));
	return results;
}

/** 按块并发调用后台模型：每块独立摘要，不广播上代摘要，严格保持块序。 */
export async function summarizeWithModel(input: LlmInput): Promise<LlmResult> {
	if (input.signal?.aborted) return { outcome: "aborted" };
	const { guidance, prewarm, summarizer } = input.config;
	const chunks = chunkMessages(input.messages, summarizer.chunkMaxTokens);
	if (chunks.length === 0) return { outcome: "ok", replies: [] };

	const isPointer = pointerShape(guidance.referenceTemplate);
	const concurrency = input.maxConcurrency ?? prewarm.maxConcurrency;
	const batch = new AbortController();
	const onAbort = () => batch.abort();
	input.signal?.addEventListener("abort", onAbort, { once: true });

	let failure: Extract<ChainResult, { ok: false }> | undefined;
	let aborted = false;
	const stop = () => aborted || failure !== undefined || batch.signal.aborted;

	try {
		const settled = await mapWithConcurrency(
			chunks,
			concurrency,
			async (chunk) => {
				const result = await completeWithFallback({
					models: summarizer.models,
					retries: summarizer.retries,
					timeoutMs: summarizer.timeoutMs,
					prompt: summaryPrompt({
						notice: guidance.archiveNotice,
						messages: chunk.messages,
					}),
					complete: input.complete,
					signal: batch.signal,
				});
				if (!result.ok) {
					if (input.signal?.aborted) {
						aborted = true;
					} else if (failure === undefined) {
						failure = result;
					}
					batch.abort();
					return undefined;
				}
				return parseCompletion(result.text, isPointer, CHUNK_LIMITS);
			},
			stop,
		);

		if (aborted || input.signal?.aborted) return { outcome: "aborted" };
		if (failure !== undefined) {
			return {
				outcome: "failed",
				tried: failure.tried,
				error: failure.error,
			};
		}
		return { outcome: "ok", replies: settled as ModelReply[] };
	} finally {
		input.signal?.removeEventListener("abort", onAbort);
	}
}
