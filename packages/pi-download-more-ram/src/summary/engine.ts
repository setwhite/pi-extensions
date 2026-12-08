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
	refreshHealth,
} from "./health.ts";
import { summarizeWithModel } from "./llm.ts";
import { renderSummary } from "./merge.ts";
import {
	modelRecord,
	programmaticRecord,
	unconfiguredReminder,
} from "./record.ts";
import { reduceSummaries } from "./reduce.ts";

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
	const ok = (record: SummaryRecord): SummaryResult => ({
		outcome: "ok",
		record,
		text: renderSummary(record),
		health: state,
	});
	const fail = (error: string): void => {
		state = recordFailure(
			state,
			deps.now(),
			summarizer.maxConsecutiveFailures,
			summarizer.cooldownMs,
			error,
		);
	};

	return {
		health: () => {
			state = refreshHealth(state, deps.now());
			return state;
		},
		admit: (side, manual) => {
			state = refreshHealth(state, deps.now());
			if (!configured(side)) return "unconfigured";
			return gate(state, deps.now(), manual);
		},
		async summarize(request): Promise<SummaryResult> {
			if (modeOf(request.side) === "programmatic") {
				return ok(programmaticRecord(guidance, request.messages));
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
				complete: request.complete ?? deps.complete,
				...(request.signal === undefined ? {} : { signal: request.signal }),
			});
			if (result.outcome === "aborted") {
				// 外部取消不是模型失败：不计数、不冷却，调用方静默收手。
				return { outcome: "aborted", health: state };
			}
			if (result.outcome === "failed") {
				fail(result.error);
				return {
					outcome: "failed",
					tried: result.tried,
					error: result.error,
					health: state,
				};
			}

			state = recordSuccess(state);
			return ok(modelRecord(guidance, result.replies));
		},
		async reduce(request): Promise<SummaryResult> {
			const now = deps.now();
			state = refreshHealth(state, now);
			const allowLlm =
				summarizer.phaseMode === "llm" &&
				summarizer.models.length > 0 &&
				gate(state, now, request.manual === true) === "allow";
			const result = await reduceSummaries({
				config,
				records: request.records,
				...(request.previousSummary === undefined
					? {}
					: { previousSummary: request.previousSummary }),
				...(request.focus === undefined ? {} : { focus: request.focus }),
				...(allowLlm ? { complete: request.complete ?? deps.complete } : {}),
				...(request.signal === undefined ? {} : { signal: request.signal }),
			});
			if (result.outcome === "aborted") {
				return { outcome: "aborted", health: state };
			}
			if (result.source === "llm") state = recordSuccess(state);
			else if (result.error !== undefined) fail(result.error);
			return {
				outcome: "ok",
				record: result.record,
				text: result.text,
				health: state,
				source: result.source,
			};
		},
	};
}
