import type { Config } from "../config/index.ts";
import { completeWithFallback } from "./complete.ts";
import type { Complete, SummaryRecord } from "./contract.ts";
import { programmaticReduce, renderSummary } from "./merge.ts";
import {
	parseCompletion,
	pointerShape,
	REDUCE_LIMITS,
	reducePrompt,
} from "./prompt.ts";

export interface ReduceInput {
	config: Config;
	records: readonly SummaryRecord[];
	previousSummary?: string;
	focus?: string;
	complete?: Complete;
	signal?: AbortSignal;
}

export type ReduceOutcome =
	| {
			outcome: "ok";
			record: SummaryRecord;
			text: string;
			source: "shortcut" | "llm" | "programmatic";
			error?: string;
	  }
	| { outcome: "aborted" };

const hasText = (value: string | undefined) => (value?.trim() ?? "") !== "";

/** Reduce 直出捷径判定：单块（或空块）且无上代摘要与 focus、未超上限时可直接输出。 */
export function canShortcutReduce(
	records: readonly SummaryRecord[],
	previousSummary: string | undefined,
	focus: string | undefined,
): SummaryRecord | undefined {
	if (hasText(previousSummary) || hasText(focus)) return undefined;
	if (records.length === 0) {
		return { notice: "", facts: [], open: [], done: [] };
	}
	if (records.length !== 1) return undefined;
	const [only] = records;
	if (
		only === undefined ||
		only.facts.length > REDUCE_LIMITS.facts ||
		only.open.length > REDUCE_LIMITS.open ||
		only.done.length > REDUCE_LIMITS.done
	) {
		return undefined;
	}
	return only;
}

const isEmptyReply = (reply: {
	facts: readonly string[];
	open: readonly string[];
	done: readonly string[];
}) =>
	reply.facts.length === 0 &&
	reply.open.length === 0 &&
	reply.done.length === 0;

function okOutcome(
	record: SummaryRecord,
	source: "shortcut" | "llm" | "programmatic",
	error?: string,
): ReduceOutcome {
	return {
		outcome: "ok",
		record,
		text: renderSummary(record),
		source,
		...(error === undefined ? {} : { error }),
	};
}

/**
 * 两阶段摘要的 Reduce 合流：
 * 1. 单块无上代摘要无 focus 且不超上限 -> 零模型调用直出；
 * 2. phaseMode === "llm" 且有模型与 complete -> 仅发 1 次轻量 Reduce 请求；
 * 3. phaseMode === "programmatic" 或 Reduce 请求失败 -> 程序归一化去重并最新优先截断。
 */
export async function reduceSummaries(
	input: ReduceInput,
): Promise<ReduceOutcome> {
	if (input.signal?.aborted) return { outcome: "aborted" };
	const { guidance, summarizer } = input.config;
	const notice = guidance.archiveNotice;
	const isPointer = pointerShape(guidance.referenceTemplate);

	const direct = canShortcutReduce(
		input.records,
		input.previousSummary,
		input.focus,
	);
	if (direct !== undefined) {
		return okOutcome(
			{
				notice: direct.notice.trim() === "" ? notice : direct.notice,
				facts: [...direct.facts],
				open: [...direct.open],
				done: [...direct.done],
			},
			"shortcut",
		);
	}

	const fallback = (error?: string): ReduceOutcome =>
		okOutcome(
			programmaticReduce(
				notice,
				input.records,
				input.previousSummary,
				isPointer,
			),
			"programmatic",
			error,
		);

	if (
		summarizer.phaseMode === "programmatic" ||
		input.complete === undefined ||
		summarizer.models.length === 0
	) {
		return fallback();
	}

	const result = await completeWithFallback({
		models: summarizer.models,
		retries: summarizer.retries,
		timeoutMs: summarizer.timeoutMs,
		prompt: reducePrompt({
			notice,
			previousSummary: input.previousSummary,
			records: input.records,
			focus: input.focus,
		}),
		complete: input.complete,
		signal: input.signal,
	});
	if (!result.ok) {
		return result.aborted ? { outcome: "aborted" } : fallback(result.error);
	}

	const parsed = parseCompletion(result.text, isPointer, REDUCE_LIMITS);
	if (isEmptyReply(parsed)) return fallback();
	return okOutcome({ notice, ...parsed }, "llm");
}
