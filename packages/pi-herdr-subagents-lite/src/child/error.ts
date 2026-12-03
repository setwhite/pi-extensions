import type { ErrorKind } from "../protocol/index.ts";

export interface ChildFailure {
	errorKind: ErrorKind;
	errorMessage: string;
}

/** 只认明确的限流特征：不刮终端，也不猜 provider 私有文案。 */
const RATE_LIMITED =
	/\b429\b|rate[ _-]?limit|too many requests|quota|resource[_ ]exhausted/i;

const MAX_REASON = 300;

/** 错误原因只留第一行与有限长度：父代理要的是能不能重试，不是整段堆栈。 */
export function conciseReason(raw: string): string {
	const first = raw.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
	return first.length > MAX_REASON ? first.slice(0, MAX_REASON) : first;
}

export function childFailure(
	outcome: string | undefined,
	stopReason: string | undefined,
	rawMessage: string | undefined,
): ChildFailure | undefined {
	if (outcome === "aborted" || stopReason === "aborted") {
		return {
			errorKind: "aborted",
			errorMessage:
				rawMessage === undefined || rawMessage.trim() === ""
					? "the child turn was aborted"
					: conciseReason(rawMessage),
		};
	}
	const failed =
		outcome === "error" || stopReason === "error" || stopReason === "length";
	if (!failed) {
		return undefined;
	}
	const fallback =
		stopReason === "length"
			? "the child response was truncated (stopReason: length)"
			: "the child turn ended with an error";
	const errorMessage =
		rawMessage === undefined || rawMessage.trim() === ""
			? fallback
			: conciseReason(rawMessage);
	return {
		errorKind: RATE_LIMITED.test(errorMessage) ? "rate_limited" : "error",
		errorMessage,
	};
}
