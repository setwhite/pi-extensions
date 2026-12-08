import type {
	HealthState,
	Summarizer,
	SummarizerDeps,
	SummaryRecord,
	SummaryResult,
	SummarySide,
} from "./contract.ts";
import {
	gate,
	IDLE_HEALTH,
	recordFailure,
	recordSuccess,
	settle,
} from "./health.ts";
import { summarizeWithModel } from "./llm.ts";
import { mergeSummaries, renderSummary } from "./merge.ts";
import {
	modelRecord,
	programmaticRecord,
	unconfiguredReminder,
} from "./record.ts";

/** 模块入口：一个会话一份健康状态，模型、时钟与冷页路径都由调用方注入。 */
export function createSummarizer(deps: SummarizerDeps): Summarizer {
	const { config } = deps;
	const { guidance, summarizer } = config;
	let state: HealthState = IDLE_HEALTH;

	const modeOf = (side: SummarySide) =>
		side === "tool" ? summarizer.toolMode : summarizer.phaseMode;
	/** 这一侧有没有总结器：纯程序随时可用，llm 要有模型。 */
	const configured = (side: SummarySide) =>
		modeOf(side) === "programmatic" || summarizer.models.length > 0;

	const assemble = (
		previous: readonly SummaryRecord[] | undefined,
		record: SummaryRecord,
	): SummaryRecord => mergeSummaries([...(previous ?? []), record]);

	return {
		health: () => {
			state = settle(state, deps.now());
			return state;
		},
		admit: (side, manual) => {
			state = settle(state, deps.now());
			if (!configured(side)) return "unconfigured";
			return gate(state, deps.now(), manual);
		},
		async summarize(request): Promise<SummaryResult> {
			if (modeOf(request.side) === "programmatic") {
				const record = assemble(
					request.previous,
					programmaticRecord(guidance, request.messages),
				);
				return {
					outcome: "ok",
					record,
					text: renderSummary(record),
					health: state,
				};
			}
			// 准入已经挡过一次；直接调 summarize 的调用方仍要拿到同一条提醒。
			if (!configured(request.side)) {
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

			const result = await summarizeWithModel({
				config,
				messages: request.messages,
				previous: request.previous,
				complete: request.complete ?? deps.complete,
				...(request.signal === undefined ? {} : { signal: request.signal }),
			});
			if (result.outcome === "aborted") {
				// 外部取消不是模型失败：不计数、不冷却，调用方静默收手。
				return { outcome: "aborted", health: state };
			}
			if (result.outcome === "failed") {
				state = recordFailure(
					state,
					deps.now(),
					summarizer.maxConsecutiveFailures,
					summarizer.cooldownMs,
					result.error,
				);
				return {
					outcome: "failed",
					tried: result.tried,
					error: result.error,
					health: state,
				};
			}

			state = recordSuccess(state);
			const record = assemble(
				request.previous,
				modelRecord(guidance, result.replies),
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
