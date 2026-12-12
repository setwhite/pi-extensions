import type { Config } from "../config/index.ts";
import type { PageListEntry, PageRef } from "../directory/index.ts";
import {
	nextPageNumber,
	type PageEntry,
	type PagePlan,
	type PageTurn,
	type PageWriteTarget,
	planPages,
	preparePageFile,
} from "../pages/index.ts";
import { cutPoints } from "../plan/index.ts";
import type { PrewarmPage } from "../prewarm/index.ts";
import { firstLine } from "./text.ts";
import type { ViewEntry } from "./types.ts";

export async function planPrewarmPages(
	cold: readonly ViewEntry[],
	previous: readonly PageRef[],
	target: PageWriteTarget,
	config: Config,
): Promise<PrewarmPage[]> {
	const firstPage = await nextPageNumber(
		target,
		previous.map((page) => page.number),
	);
	const plans = planPages(pageTurns(cold), {
		minTokens: config.pages.minTokens,
		maxBytes: config.pages.maxBytes,
		firstPage,
	});
	const pages: PrewarmPage[] = [];
	for (const page of plans) {
		const file = await preparePageFile(page, target);
		pages.push({ file, entry: { ...pageListOfPlan(page), path: file.path } });
	}
	return pages;
}

/** 会话条目进页的唯一映射：工具结果用工具名，其余用条目种类。 */
export function pageEntryOf(entry: ViewEntry): PageEntry {
	return {
		index: entry.rawIndex + 1,
		role: entry.kind === "toolResult" ? (entry.toolName ?? "tool") : entry.kind,
		content: entry.text,
		...(entry.command === undefined ? {} : { tool: entry.command }),
	};
}

function pageTurns(entries: readonly ViewEntry[]): PageTurn[] {
	const ends = cutPoints(entries);
	ends.push(entries.length);
	let start = 0;
	return ends.map((end) => {
		const turn = { entries: entries.slice(start, end).map(pageEntryOf) };
		start = end;
		return turn;
	});
}

function pageListOfPlan(plan: PagePlan): PageListEntry {
	const entries = plan.turns.flatMap((turn) => turn.entries);
	return {
		number: plan.number,
		from: plan.from,
		to: plan.to,
		task: plan.task,
		anchors: entries
			.filter((entry) => entry.role === "user")
			.map((entry) => firstLine(entry.content)),
		tools: entries
			.filter((entry) => entry.role !== "user" && entry.role !== "assistant")
			.map((entry) => entry.role),
	};
}
