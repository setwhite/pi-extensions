import type { SummaryRecord, TranscriptMessage } from "./contract.ts";
import { mergeSummaries, renderSummary } from "./merge.ts";

/** 把 referenceTemplate 的两个占位符换成调用方给的值：{path} 只认冷页落盘路径。 */
export function renderReference(
	template: string,
	topic: string,
	path: string,
): string {
	return template.replaceAll("{topic}", topic).replaceAll("{path}", path);
}

/** 模板里 {topic} 之前的字面前缀；模型写出的这种行由程序丢弃，指针只由程序产出。 */
export function pointerPrefix(template: string): string {
	const [head = ""] = template.split("{topic}");
	return head.trim();
}

export interface PromptInput {
	notice: string;
	messages: readonly TranscriptMessage[];
	previous?: readonly SummaryRecord[];
}

function history(previous: readonly SummaryRecord[] | undefined): string[] {
	if (previous === undefined || previous.length === 0) return [];
	return ["Existing summary:", renderSummary(mergeSummaries(previous)), ""];
}

/**
 * 简短英文提示词：只有 {topic} 一个占位符，工具禁令只出现一次，
 * 不复述配置字段的含义，路径由程序拼而不是模型写。
 */
export function summaryPrompt(input: PromptInput): string {
	return [
		input.notice,
		"",
		...history(input.previous),
		"Messages:",
		...input.messages.map((message) => `[${message.role}] ${message.text}`),
		"",
		"Reply with exactly this shape and nothing else:",
		"topic: {topic}",
		"facts:",
		"- one checkable fact per line",
		"",
		"Set {topic} to one short line naming the work.",
		"Facts must be checkable: paths, commands, exit codes, versions, decisions.",
		"Keep every existing pointer line unchanged.",
		"Do not call tools.",
	].join("\n");
}

export interface ModelReply {
	topic: string;
	facts: string[];
}

/** 解析 topic 行与事实行。指针形状的行由程序重新渲染，模型写了也不采用。 */
export function parseCompletion(text: string, prefix: string): ModelReply {
	const lines = text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");
	const topic =
		lines
			.find((line) => line.toLowerCase().startsWith("topic:"))
			?.slice("topic:".length)
			.trim() ?? "";
	const facts = lines
		.filter((line) => line.startsWith("- "))
		.map((line) => line.slice(2).trim())
		.filter(
			(line) => line !== "" && (prefix === "" || !line.startsWith(prefix)),
		);
	return { topic, facts };
}
