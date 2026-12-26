import { HerdrError } from "../herdr/index.ts";
import type { StartVerdict } from "./rules.ts";

export { errorText } from "../protocol/index.ts";

const GONE_CODES = new Set([
	"agent_not_found",
	"agent_not_running",
	"pane_not_found",
]);

/** 只有明确表示 pane 或 agent 已经消失的错误才清掉旧句柄；断连等不确定错误保留。 */
export function paneGone(error: unknown): boolean {
	if (error instanceof HerdrError) return GONE_CODES.has(error.code);
	const record = error as { code?: unknown; message?: unknown } | null;
	const code = typeof record?.code === "string" ? record.code : undefined;
	if (code !== undefined) return GONE_CODES.has(code);
	const message =
		typeof record?.message === "string" ? record.message : String(error);
	return /^(?:agent_not_found|agent_not_running|pane_not_found)\b/.test(
		message,
	);
}

export class ToolError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "ToolError";
		this.code = code;
	}
}

/** spawn 前置校验失败：错误码与提示只在工具面出现一次。 */
export function startError(
	verdict: Exclude<StartVerdict, "ok">,
	id: string,
	maxConcurrent: number,
): ToolError {
	if (verdict === "invalid_id") {
		return new ToolError(
			"invalid_id",
			`"${id}" must match ^[a-z][a-z0-9_-]{0,31}$`,
		);
	}
	if (verdict === "duplicate_id") {
		return new ToolError(
			"duplicate_id",
			`a run named "${id}" already exists in this session`,
		);
	}
	return new ToolError(
		"max_concurrent",
		`${maxConcurrent} runs are already active; wait or stop one`,
	);
}
