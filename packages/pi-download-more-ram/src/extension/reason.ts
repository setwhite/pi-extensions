import type { SummaryResult } from "../summary/index.ts";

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
