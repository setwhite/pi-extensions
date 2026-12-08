import type { SummaryRecord, TranscriptMessage } from "./contract.ts";

export {
	CHUNK_LIMITS,
	type ModelReply,
	parseCompletion,
	pointerShape,
	REDUCE_LIMITS,
	type RecordLimits,
} from "./parse.ts";

export interface PromptInput {
	notice: string;
	messages: readonly TranscriptMessage[];
}

/**
 * Map 阶段单块提示词：不广播上代摘要，只要求 facts / open / done 三段精简输出。
 * 路径与 topic 由程序按落盘结果拼，模型不写指针。
 */
export function summaryPrompt(input: PromptInput): string {
	return [
		input.notice,
		"",
		"Messages:",
		...input.messages.map((message) => `[${message.role}] ${message.text}`),
		"",
		"Reply with only these three sections and no extra preamble:",
		"facts:",
		"- up to 12 concise verifiable facts (conclusions, paths, commands, exit codes, versions, decisions)",
		"open:",
		"- up to 5 unresolved items or blockers (omit items if none)",
		"done:",
		"- up to 5 completed milestones or resolved items (omit items if none)",
		"",
		"Skip filler, greetings, and intermediate retry chatter.",
		"Do not call tools.",
	].join("\n");
}

export interface ReducePromptInput {
	notice: string;
	previousSummary?: string;
	records: readonly SummaryRecord[];
	focus?: string;
}

function chunkLines(record: SummaryRecord, index: number): string[] {
	const lines = [`Chunk ${index}:`];
	const append = (label: string, items: readonly string[]) => {
		if (items.length === 0) return;
		lines.push(`${label}:`);
		for (const item of items) lines.push(`- ${item}`);
	};
	append("facts", record.facts);
	append("open", record.open);
	append("done", record.done);
	return lines;
}

/** Reduce 合流提示词：只收上代摘要、按时间排列的块摘要与可选 focus，不重发原始消息。 */
export function reducePrompt(input: ReducePromptInput): string {
	const parts: string[] = [input.notice, ""];
	const previous = input.previousSummary?.trim() ?? "";
	if (previous !== "") parts.push("Previous summary:", previous, "");
	parts.push("Chunk summaries (chronological):");
	input.records.forEach((record, index) => {
		parts.push(...chunkLines(record, index + 1));
	});
	const focus = input.focus?.trim() ?? "";
	if (focus !== "") parts.push("", "Focus:", focus);
	parts.push(
		"",
		"Merge and deduplicate into one concise summary. Later chunks supersede outdated state from earlier chunks or the previous summary. Preserve unresolved items.",
		...(focus === ""
			? []
			: ["Prioritize details relevant to the Focus section."]),
		"Reply with only these three sections and no extra preamble:",
		"facts:",
		"- up to 25 concise verifiable facts",
		"open:",
		"- up to 8 unresolved items (omit items if none)",
		"done:",
		"- up to 8 completed items (omit items if none)",
		"",
		"Do not call tools.",
	);
	return parts.join("\n");
}
