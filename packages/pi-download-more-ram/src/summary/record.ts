import type { Config } from "../config/index.ts";
import type {
	SummaryRecord,
	SummarySide,
	TranscriptMessage,
} from "./contract.ts";
import { programmaticSummary } from "./programmatic.ts";
import { type ModelReply, renderReference } from "./prompt.ts";

/** 未配模型时的那条提醒：说清怎么配，不擅自切换纯程序。 */
export function unconfiguredReminder(side: SummarySide): string {
	const mode = side === "tool" ? "summarizer.toolMode" : "summarizer.phaseMode";
	return `summarizer.models is empty while ${mode} is "llm". Add backend model ids to summarizer.models, or set ${mode} to "programmatic".`;
}

/** 模型只给 {topic} 与事实；{path} 永远取冷页落盘路径，模型写了指针也不采用。 */
export function modelRecord(
	guidance: Config["guidance"],
	replies: readonly ModelReply[],
	coldPagePath: string,
): SummaryRecord {
	return {
		notice: guidance.archiveNotice,
		facts: replies.flatMap((reply) => reply.facts),
		open: [],
		done: [],
		pointers: [
			renderReference(
				guidance.referenceTemplate,
				replies[0]?.topic || "archived history",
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
