import type { Config } from "../config/index.ts";
import type {
	SummaryRecord,
	SummarySide,
	TranscriptMessage,
} from "./contract.ts";
import { mergeSummaries } from "./merge.ts";
import { programmaticSummary } from "./programmatic.ts";
import type { ModelReply } from "./prompt.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isText = (value: unknown): value is string => typeof value === "string";

const isTextList = (value: unknown): value is string[] =>
	Array.isArray(value) && value.every((item) => isText(item));

/** 读回磁盘上的预热缓存：字段不齐就判无效，宁可重算也不带半份摘要进上下文。 */
export function parseStoredRecord(stored: unknown): SummaryRecord | undefined {
	if (!isRecord(stored)) return undefined;
	const { notice, facts, open, done } = stored;
	if (!isText(notice)) return undefined;
	if (!isTextList(facts) || !isTextList(open)) return undefined;
	if (!isTextList(done)) return undefined;
	return { notice, facts, open, done };
}

/** 未配模型时的那条提醒：说清怎么配，不擅自切换纯程序。 */
export function unconfiguredReminder(side: SummarySide): string {
	const mode = side === "tool" ? "summarizer.toolMode" : "summarizer.phaseMode";
	return `summarizer.models is empty while ${mode} is "llm". Add backend model ids to summarizer.models, or set ${mode} to "programmatic".`;
}

/** 冷页 topic 上限：一行、折叠空白、80 个码点，够读出主题又不至撑破一行。 */
const TOPIC_LIMIT = 80;

/**
 * 把一段文本压成一行 topic：换行与多余空白折叠，首尾去掉，再按码点截断。
 * 按码点而不是 UTF-16 码元：slice 会把 emoji 切成孤立代理，写盘时变成 U+FFFD。
 */
export function cleanTopic(topic: string): string {
	const collapsed = topic.trim().replace(/\s+/g, " ");
	return Array.from(collapsed).slice(0, TOPIC_LIMIT).join("");
}

/** 将各块解析后的 facts / open / done 组装为 SummaryRecord；指针仍由 compaction 层渲染。 */
export function modelRecord(
	guidance: Config["guidance"],
	replies: readonly ModelReply[],
): SummaryRecord {
	if (replies.length === 0) {
		return { notice: guidance.archiveNotice, facts: [], open: [], done: [] };
	}
	if (replies.length === 1) {
		const [only] = replies;
		return {
			notice: guidance.archiveNotice,
			facts: [...(only?.facts ?? [])],
			open: [...(only?.open ?? [])],
			done: [...(only?.done ?? [])],
		};
	}
	return mergeSummaries(
		replies.map((reply) => ({
			notice: guidance.archiveNotice,
			facts: reply.facts,
			open: reply.open,
			done: reply.done,
		})),
	);
}

/** 显式纯程序抽取，只在对应侧设成 "programmatic" 时走这里，零模型请求。 */
export function programmaticRecord(
	guidance: Config["guidance"],
	messages: readonly TranscriptMessage[],
): SummaryRecord {
	return programmaticSummary({
		notice: guidance.archiveNotice,
		messages,
	});
}
