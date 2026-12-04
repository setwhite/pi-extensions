import type { StartVerdict } from "./rules.ts";

export { errorText } from "../protocol/index.ts";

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
