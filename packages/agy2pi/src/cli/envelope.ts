import type {
	ChildResult,
	Envelope,
	RunMeta,
} from "pi-herdr-subagents-lite/protocol";
import { buildEnvelope } from "pi-herdr-subagents-lite/run";
import type { CliIo } from "./types.ts";

/** 模型要据此决定下一步；SKILL 的失败段落必须覆盖每一个键。 */
export const ERROR_HINTS: Record<string, string> = {
	rate_limited: "rate limited; do not retry blindly",
	aborted: "aborted; the pane is kept for takeover",
};

/** run.json + result.json → 信封：字段口径与 run/result.ts 的白名单一致。 */
export function envelopeOf(
	meta: RunMeta,
	result: ChildResult | undefined,
	limit: number,
): Envelope {
	const envelope = buildEnvelope(meta, result, limit);
	if (result?.errorKind !== undefined) {
		envelope.errorKind = result.errorKind;
	}
	if (envelope.summary === undefined && result?.errorMessage !== undefined) {
		envelope.summary = result.errorMessage;
	}
	return envelope;
}

/** 结算信封：绝不输出 sessionFile、runDir 与 workspaceId。 */
export function renderEnvelope(envelope: Envelope): string {
	const lines = [`[subagent ${envelope.id}] ${envelope.status}`];
	if (envelope.runKey !== undefined) {
		lines.push(`runKey: ${envelope.runKey}`);
	}
	if (envelope.errorKind !== undefined) {
		const hint = ERROR_HINTS[envelope.errorKind];
		lines.push(
			hint === undefined
				? `error: ${envelope.errorKind}`
				: `error: ${envelope.errorKind} (${hint})`,
		);
	}
	if (envelope.summary !== undefined) {
		lines.push(envelope.summary);
	}
	for (const question of envelope.questions ?? []) {
		const context =
			question.context === undefined ? "" : ` (${question.context})`;
		const options =
			question.options === undefined
				? ""
				: ` [${question.options.join(" | ")}]`;
		lines.push(`? ${question.question}${context}${options}`);
	}
	if (envelope.paths.worktree !== undefined) {
		lines.push(`worktree: ${envelope.paths.worktree}`);
	}
	if (envelope.paths.output !== undefined) {
		lines.push(`full text: ${envelope.paths.output}`);
	}
	if (envelope.truncated === true) {
		lines.push("(summary truncated; the full text is in the file above)");
	}
	return lines.join("\n");
}

/** 卡死软提醒：单行即时输出，进程继续阻塞等待。 */
export function renderStall(envelope: Envelope): string {
	const seconds = Math.round((envelope.silentMs ?? 0) / 1000);
	return `[subagent ${envelope.id}] running (stalled, runKey: ${envelope.runKey}, silent ${seconds}s; pane still open)`;
}

export function renderSuperseded(id: string, runKey: string): string {
	return `[subagent ${id}] superseded (runKey: ${runKey})`;
}

/** 结算结果 → stdout + 退出码：子代理 failed 与接管让位都算 CLI 正常结束。 */
export function printSettled(
	io: CliIo,
	id: string,
	runKey: string,
	settled: Envelope | "superseded",
): number {
	io.out(
		settled === "superseded"
			? renderSuperseded(id, runKey)
			: renderEnvelope(settled),
	);
	return 0;
}
