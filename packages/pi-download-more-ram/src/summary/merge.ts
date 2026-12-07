import type { SummaryRecord } from "./contract.ts";

function unique(items: readonly string[]): string[] {
	return [...new Set(items)];
}

/**
 * 按任务合并多份旧摘要：未完成项全留，已完成项与重复事实、重复指针只留第一次出现的那份。
 * 指针整行照抄，不重算、不改写。
 */
export function mergeSummaries(
	records: readonly SummaryRecord[],
): SummaryRecord {
	const notice =
		[...records].reverse().find((record) => record.notice.trim() !== "")
			?.notice ?? "";
	return {
		notice,
		facts: unique(records.flatMap((record) => record.facts)),
		open: unique(records.flatMap((record) => record.open)),
		done: unique(records.flatMap((record) => record.done)),
		pointers: unique(records.flatMap((record) => record.pointers)),
	};
}

function section(
	lines: string[],
	title: string,
	items: readonly string[],
): void {
	if (items.length === 0) return;
	lines.push("", `## ${title}`);
	for (const item of items) lines.push(`- ${item}`);
}

/** 摘要正文：归档声明、凭据、任务、路径指针。指针是整行原样保留的句子，不加列表符号。 */
export function renderSummary(record: SummaryRecord): string {
	const lines: string[] = [];
	if (record.notice.trim() !== "") lines.push(record.notice);
	section(lines, "Facts", record.facts);
	section(lines, "Open", record.open);
	section(lines, "Done", record.done);
	if (record.pointers.length > 0) {
		lines.push("", "## Pages");
		for (const pointer of record.pointers) lines.push(pointer);
	}
	return lines.join("\n");
}
