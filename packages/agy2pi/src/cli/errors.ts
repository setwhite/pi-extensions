import { withoutHandles } from "pi-herdr-subagents-lite/protocol";
import type { CliIo } from "./types.ts";

export const CLI_CODES = [
	"invalid_args",
	"invalid_id",
	"duplicate_id",
	"unknown_id",
	"ambiguous_id",
	"max_concurrent",
	"not_ready",
	"cancelled",
	"not_in_herdr",
	"read_failed",
	"write_failed",
	"agy_missing",
	"install_failed",
] as const;

export type CliCode = (typeof CLI_CODES)[number];

/** CLI 调用层错误：退出码恒为 1；子代理业务失败不走这里。 */
export class CliError extends Error {
	readonly code: CliCode;

	constructor(code: CliCode, message: string) {
		super(message);
		this.name = "CliError";
		this.code = code;
	}
}

function codeOf(error: unknown): string | undefined {
	const code = (error as { code?: unknown } | null)?.code;
	return typeof code === "string" ? code : undefined;
}

/** stderr 一行 `<code|error>: <message>`，退出码 1。Core 的 ToolError 也按 code 报。 */
export function fail(io: CliIo, error: unknown): number {
	const message = withoutHandles(
		error instanceof Error ? error.message : String(error),
	);
	const code = codeOf(error);
	io.err(code === undefined ? `error: ${message}` : `${code}: ${message}`);
	return 1;
}
