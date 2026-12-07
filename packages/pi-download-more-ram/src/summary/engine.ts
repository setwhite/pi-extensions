import { chunkMessages } from "./chunk.ts";
import { completeWithFallback } from "./complete.ts";
import type {
	HealthState,
	Summarizer,
	SummarizerDeps,
	SummaryRecord,
	SummaryResult,
	TranscriptMessage,
} from "./contract.ts";
import {
	gate,
	IDLE_HEALTH,
	recordFailure,
	recordSuccess,
	settle,
} from "./health.ts";
import { mergeSummaries, renderSummary } from "./merge.ts";
import {
	type ModelReply,
	parseCompletion,
	pointerShape,
	summaryPrompt,
} from "./prompt.ts";
import {
	modelRecord,
	programmaticRecord,
	unconfiguredReminder,
} from "./record.ts";

/** 模块入口：一个会话一份健康状态，模型、时钟与冷页路径都由调用方注入。 */
export function createSummarizer(deps: SummarizerDeps): Summarizer {
	const { config } = deps;
	let state: HealthState = IDLE_HEALTH;

	const promptFor = (
		messages: readonly TranscriptMessage[],
		previous: readonly SummaryRecord[] | undefined,
	): string =>
		summaryPrompt({
			notice: config.guidance.archiveNotice,
			messages,
			previous,
		});

	const assemble = (
		previous: readonly SummaryRecord[] | undefined,
		record: SummaryRecord,
	): SummaryRecord => mergeSummaries([...(previous ?? []), record]);

	return {
		health: () => {
			state = settle(state, deps.now());
			return state;
		},
		async summarize(request): Promise<SummaryResult> {
			const { guidance, summarizer } = config;
			state = settle(state, deps.now());
			const mode =
				request.side === "tool" ? summarizer.toolMode : summarizer.phaseMode;

			if (mode === "programmatic") {
				const record = assemble(
					request.previous,
					programmaticRecord(
						guidance,
						request.messages,
						request.coldPagePath,
						request.side,
					),
				);
				return {
					outcome: "ok",
					record,
					text: renderSummary(record),
					health: state,
				};
			}
			if (summarizer.models.length === 0) {
				return {
					outcome: "unconfigured",
					reminder: unconfiguredReminder(request.side),
					health: state,
				};
			}

			const allowed = gate(state, deps.now(), request.manual === true);
			if (allowed === "cooling_down") {
				return {
					outcome: "cooling_down",
					resumeAt: state.coolingUntil,
					health: state,
				};
			}
			if (allowed === "circuit_open") {
				return { outcome: "circuit_open", health: state };
			}

			const isPointer = pointerShape(guidance.referenceTemplate);
			const replies: ModelReply[] = [];
			const chunks = chunkMessages(request.messages, summarizer.chunkMaxTokens);
			for (const chunk of chunks) {
				const result = await completeWithFallback({
					models: summarizer.models,
					retries: summarizer.retries,
					timeoutMs: summarizer.timeoutMs,
					prompt: promptFor(chunk.messages, request.previous),
					complete: request.complete ?? deps.complete,
					signal: request.signal,
				});
				if (!result.ok) {
					// 外部取消不是模型失败：不计数、不冷却，调用方静默收手。
					if (result.aborted) return { outcome: "aborted", health: state };
					state = recordFailure(
						state,
						deps.now(),
						summarizer.maxConsecutiveFailures,
						summarizer.cooldownMs,
					);
					return { outcome: "failed", tried: result.tried, health: state };
				}
				replies.push(parseCompletion(result.text, isPointer));
			}

			state = recordSuccess(state);
			const record = assemble(
				request.previous,
				modelRecord(guidance, replies, request.coldPagePath),
			);
			return {
				outcome: "ok",
				record,
				text: renderSummary(record),
				health: state,
			};
		},
	};
}
