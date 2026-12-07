import type { Config } from "../config/index.ts";
import type {
	SummaryRecord,
	SummarySide,
	TranscriptMessage,
} from "./contract.ts";
import { programmaticSummary } from "./programmatic.ts";
import { type ModelReply, renderReference } from "./prompt.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === "string";

const isTextList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => isText(item));

/** 读回磁盘上的预热缓存：字段不齐就判无效，宁可重算也不带半份摘要进上下文。 */
export function parseStoredRecord(stored: unknown): SummaryRecord | undefined {
	if (!isRecord(stored)) return undefined;
	const { notice, facts, open, done, pointers } = stored;
	if (!isText(notice)) return undefined;
	if (!isTextList(facts) || !isTextList(open)) return undefined;
	if (!isTextList(done) || !isTextList(pointers)) return undefined;
	return { notice, facts, open, done, pointers };
}

/** 未配模型时的那条提醒：说清怎么配，不擅自切换纯程序。 */
export function unconfiguredReminder(side: SummarySide): string {
	const mode = side === "tool" ? "summarizer.toolMode" : "summarizer.phaseMode";
	return `summarizer.models is empty while ${mode} is "llm". Add backend model ids to summarizer.models, or set ${mode} to "programmatic".`;
}

/** 指针里的 topic 上限：一行、折叠空白、80 个码点，够读出主题又不至撑破一行。 */
const TOPIC_LIMIT = 80;

/**
 * 把模型的 topic 压成一行：换行与多余空白折叠，首尾去掉，再截断。
 * 按码点截断而不是按 UTF-16 码元：slice 会把 emoji 切成孤立代理，
 * 写盘时变成一个 U+FFFD。
 */
export function cleanTopic(topic: string): string {
	const collapsed = topic.trim().replace(/\s+/g, " ");
	return Array.from(collapsed).slice(0, TOPIC_LIMIT).join("");
}

/**
 * 模型只给 {topic} 与事实；{path} 永远取冷页落盘路径，模型写了指针也不采用。
 * topic 取第一个非空的那段回复：分块时首段没写 topic 不该丢掉后面段的主题。
 */
export function modelRecord(
	guidance: Config["guidance"],
	replies: readonly ModelReply[],
	coldPagePath: string,
): SummaryRecord {
	const written = replies.find((reply) => reply.topic.trim() !== "")?.topic;
	return {
		notice: guidance.archiveNotice,
		facts: replies.flatMap((reply) => reply.facts),
		open: [],
		done: [],
		pointers: [
			renderReference(
				guidance.referenceTemplate,
				cleanTopic(written ?? "") || "archived history",
				coldPagePath,
			),
		],
	};
}

/** 显式纯程序抽取，只在对应侧设成 "programmatic" 时走这里，零模型请求。 */
export function programmaticRecord(
	guidance: Config["guidance"],
	messages: readonly TranscriptMessage[],
	coldPagePath: string,
	side: SummarySide,
): SummaryRecord {
	return programmaticSummary({
		notice: guidance.archiveNotice,
		referenceTemplate: guidance.referenceTemplate,
		coldPagePath,
		messages,
		label: side === "tool" ? "tool output" : "archived turns",
	});
}
