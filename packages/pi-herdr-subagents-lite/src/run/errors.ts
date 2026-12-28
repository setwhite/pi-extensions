import { HerdrError } from "../herdr/index.ts";
import { ToolError } from "../protocol/index.ts";
import { ID_PATTERN } from "./rules.ts";

export { errorText, ToolError } from "../protocol/index.ts";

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

/** id 的前置校验：run 与 fleet 共用，错误码与提示只写一次。 */
export function assertNewId(id: string, taken: boolean): void {
	if (!ID_PATTERN.test(id)) {
		throw new ToolError(
			"invalid_id",
			`"${id}" must match ${ID_PATTERN.source}`,
		);
	}
	if (taken) {
		throw new ToolError(
			"duplicate_id",
			`"${id}" already exists in this session; steer it, or pick another id`,
		);
	}
}
