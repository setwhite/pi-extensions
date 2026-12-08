import type { Config } from "../config/index.ts";
import { chunkMessages } from "./chunk.ts";
import { completeWithFallback } from "./complete.ts";
import type { Complete, SummaryRecord, TranscriptMessage } from "./contract.ts";
import {
	type ModelReply,
	parseCompletion,
	pointerShape,
	summaryPrompt,
} from "./prompt.ts";

export interface LlmInput {
	config: Config;
	messages: readonly TranscriptMessage[];
	previous?: readonly SummaryRecord[];
	complete: Complete;
	signal?: AbortSignal;
}

/** 回退链的结果：成功带每块的模型回复，失败带最后一次的真实原因。 */
export type LlmResult =
	| { outcome: "ok"; replies: ModelReply[] }
	| { outcome: "aborted" }
	| { outcome: "failed"; tried: string[]; error: string };

/** 按块调用后台模型：每块一条独立请求，回退链与超时由 complete 负责。 */
export async function summarizeWithModel(input: LlmInput): Promise<LlmResult> {
	const { guidance, summarizer } = input.config;
	const isPointer = pointerShape(guidance.referenceTemplate);
	const replies: ModelReply[] = [];
	for (const chunk of chunkMessages(
		input.messages,
		summarizer.chunkMaxTokens,
	)) {
		const result = await completeWithFallback({
			models: summarizer.models,
			retries: summarizer.retries,
			timeoutMs: summarizer.timeoutMs,
			prompt: summaryPrompt({
				notice: guidance.archiveNotice,
				messages: chunk.messages,
				previous: input.previous,
			}),
			complete: input.complete,
			signal: input.signal,
		});
		if (!result.ok) {
			return result.aborted
				? { outcome: "aborted" }
				: { outcome: "failed", tried: result.tried, error: result.error };
		}
		replies.push(parseCompletion(result.text, isPointer));
	}
	return { outcome: "ok", replies };
}
