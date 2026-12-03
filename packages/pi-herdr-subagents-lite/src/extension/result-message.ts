import type { Envelope, OutboxEntry } from "../protocol/index.ts";
import type { AgentMessage } from "./types.ts";

const ERROR_HINT: Record<string, string> = {
	rate_limited: "rate limited; do not retry blindly",
	aborted: "aborted; the pane is kept for takeover",
	error: "",
};

export const RESULT_CUSTOM_TYPE = "subagent_result";

export function renderEnvelope(envelope: Envelope): string {
	const stalled = envelope.notice === "stalled" ? " (stalled)" : "";
	const lines = [`[subagent ${envelope.id}] ${envelope.status}${stalled}`];
	if (envelope.notice === "stalled") {
		const seconds = Math.round((envelope.silentMs ?? 0) / 1000);
		lines.push(
			`no new output for ${seconds}s; the pane is still open. Steer, inspect, or stop it.`,
		);
	}
	if (envelope.errorKind !== undefined) {
		const hint = ERROR_HINT[envelope.errorKind] ?? "";
		lines.push(
			hint === ""
				? `error: ${envelope.errorKind}`
				: `error: ${envelope.errorKind} (${hint})`,
		);
	}
	if (envelope.summary !== undefined) {
		lines.push(envelope.summary);
	}
	for (const question of envelope.questions ?? []) {
		const options =
			question.options === undefined
				? ""
				: ` [${question.options.join(" | ")}]`;
		const context =
			question.context === undefined ? "" : ` (${question.context})`;
		lines.push(`? ${question.question}${context}${options}`);
	}
	const paths: string[] = [];
	if (envelope.paths.worktree !== undefined) {
		paths.push(`worktree: ${envelope.paths.worktree}`);
	}
	if (envelope.paths.output !== undefined) {
		paths.push(`full text: ${envelope.paths.output}`);
	}
	if (paths.length > 0) {
		lines.push(paths.join("\n"));
	}
	if (envelope.truncated === true) {
		lines.push("(summary truncated; the full text is in the file above)");
	}
	return lines.join("\n");
}

/** 忙时注入与空闲时 sendMessage 共用同一条消息：字段只在这里拼一次。 */
export function buildResultMessage(entries: OutboxEntry[]): AgentMessage {
	return {
		customType: RESULT_CUSTOM_TYPE,
		content: entries
			.map((entry) => renderEnvelope(entry.envelope))
			.join("\n\n"),
		display: true,
		details: undefined,
	};
}
