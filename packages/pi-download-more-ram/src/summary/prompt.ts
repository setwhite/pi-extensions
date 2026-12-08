import type { SummaryRecord, TranscriptMessage } from "./contract.ts";
import { mergeSummaries, renderSummary } from "./merge.ts";

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

/**
 * 模板结构：两个占位符换成通配，其余字面量原样转义，整行匹配。
 * 结构匹配而不是前缀匹配——模型以模板动词开头写正常事实（Run the migration twice）
 * 不会被误删，抄写指针的整行才会被丢掉。指针只由程序产出。
 */
export function pointerShape(template: string): (line: string) => boolean {
	const pattern = template
		.replace(REGEX_SPECIAL, "\\$&")
		.replaceAll("\\{topic\\}", ".*")
		.replaceAll("\\{path\\}", ".+");
	const shape = new RegExp(`^${pattern}$`);
	return (line) => shape.test(line.trim());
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
 * 简短英文提示词：只要事实，工具禁令只出现一次，不复述配置字段的含义。
 * 路径与 topic 由程序按落盘结果拼，模型不写指针。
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
		"facts:",
		"- one checkable fact per line",
		"",
		"Facts must be checkable: paths, commands, exit codes, versions, decisions.",
		"Do not call tools.",
	].join("\n");
}

export interface ModelReply {
	facts: string[];
}

/** 解析事实行。指针形状的行由程序渲染，模型写了也不采用。 */
export function parseCompletion(
	text: string,
	isPointer: (line: string) => boolean,
): ModelReply {
	const facts = text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.startsWith("- "))
		.map((line) => line.slice(2).trim())
		.filter((line) => line !== "" && !isPointer(line));
	return { facts };
}
