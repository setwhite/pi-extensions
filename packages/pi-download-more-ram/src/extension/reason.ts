import { type SummaryResult, unconfiguredReminder } from "../summary/index.ts";
import type { SessionScope } from "./scope.ts";

const CIRCUIT_NOTE = "Circuit opened; run /compact to try once, or restart pi.";
const COOLDOWN_NOTE =
	"Cooling down; the next automatic compaction retries after the cooldown.";

export type NonDraftOutcome =
	| {
			kind: "skipped";
			reason:
				| "below_watermark"
				| "nothing_to_archive"
				| "unconfigured"
				| "cooling_down"
				| "circuit_open"
				| "aborted";
	  }
	| { kind: "notice"; message: string };

/** 一次非成功摘要的可见原因：提示文案与预热槽位共用同一套措辞。 */
export function reasonOfResult(
	result: Exclude<SummaryResult, { outcome: "ok" }>,
): string {
	switch (result.outcome) {
		case "failed":
			return result.error;
		case "unconfigured":
			return result.reminder;
		case "cooling_down":
			return "cooling down";
		case "circuit_open":
			return "circuit open";
		case "aborted":
			return "aborted";
	}
}

/**
 * 提示策略：只在刚发生失败时提示一次，把熔断转变并进同一条。
 * 纯跳过（冷却期、已开的熔断、外部取消）不携带新信息，一律静默。
 */
export function noticeOf(result: SummaryResult): NonDraftOutcome {
	if (result.outcome === "unconfigured") {
		return { kind: "notice", message: result.reminder };
	}
	if (result.outcome === "failed") {
		const note =
			result.health.health === "circuit_open" ? CIRCUIT_NOTE : COOLDOWN_NOTE;
		return {
			kind: "notice",
			message: `pi-download-more-ram: summary failed (${result.tried.join(", ")}): ${result.error}. ${note}`,
		};
	}
	if (
		result.outcome === "aborted" ||
		result.outcome === "cooling_down" ||
		result.outcome === "circuit_open"
	) {
		return { kind: "skipped", reason: result.outcome };
	}
	return { kind: "skipped", reason: "nothing_to_archive" };
}

/** 未配模型：不落盘，自动路径每个会话只提醒一次，手动 /compact 每次都答复。 */
export function remindUnconfigured(
	scope: SessionScope,
	manual: boolean,
): NonDraftOutcome {
	if (!manual && scope.reminded) {
		return { kind: "skipped", reason: "unconfigured" };
	}
	scope.reminded = true;
	return { kind: "notice", message: unconfiguredReminder("phase") };
}
