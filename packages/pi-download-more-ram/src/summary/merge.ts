import type { SummaryRecord } from "./contract.ts";
import { parseCompletion, REDUCE_LIMITS, type RecordLimits } from "./prompt.ts";

/** 归一化去重键：小写、折叠空白、去末尾标点，让新表述自然覆盖旧表述。 */
function normalizeKey(item: string): string {
	return item
		.trim()
		.replace(/\s+/g, " ")
		.replace(/[.,;:!?。，；：！？]+$/g, "")
		.toLowerCase();
}

function putLatest(map: Map<string, string>, raw: string): string | undefined {
	const text = raw.trim();
	const key = normalizeKey(text);
	if (key === "") return undefined;
	map.delete(key);
	map.set(key, text);
	return key;
}

function tail(map: Map<string, string>, limit: number): string[] {
	const values = [...map.values()];
	return limit <= 0 ? [] : values.slice(-limit);
}

/**
 * 合并多份摘要：按时间顺序归一化去重，最新表述覆盖旧表述，
 * 后续块的 done 消解旧块的 open，并按最新优先截断至硬上限。
 * 指针不在这里：它由 compaction 层按本次落盘结果渲染。
 */
export function mergeSummaries(
	records: readonly SummaryRecord[],
	limits: RecordLimits = REDUCE_LIMITS,
): SummaryRecord {
	const notice =
		[...records].reverse().find((record) => record.notice.trim() !== "")
			?.notice ?? "";
	const facts = new Map<string, string>();
	const open = new Map<string, string>();
	const done = new Map<string, string>();

	for (const record of records) {
		for (const item of record.facts) putLatest(facts, item);
		for (const item of record.open) {
			const key = putLatest(open, item);
			if (key !== undefined) done.delete(key);
		}
		for (const item of record.done) {
			const key = putLatest(done, item);
			if (key !== undefined) open.delete(key);
		}
	}

	return {
		notice,
		facts: tail(facts, limits.facts),
		open: tail(open, limits.open),
		done: tail(done, limits.done),
	};
}

function previousRecordFrom(
	previousSummary: string | undefined,
	notice: string,
	isPointer: (line: string) => boolean,
): SummaryRecord | undefined {
	const trimmed = previousSummary?.trim() ?? "";
	if (trimmed === "") return undefined;
	const parsed = parseCompletion(trimmed, isPointer, REDUCE_LIMITS);
	if (
		parsed.facts.length > 0 ||
		parsed.open.length > 0 ||
		parsed.done.length > 0
	) {
		return { notice, ...parsed };
	}
	const noticeKey = normalizeKey(notice);
	const lines = trimmed
		.split("\n")
		.map((line) => line.trim())
		.filter(
			(line) =>
				line !== "" &&
				!line.startsWith("#") &&
				!isPointer(line) &&
				normalizeKey(line) !== noticeKey,
		);
	if (lines.length === 0) return undefined;
	return {
		notice,
		facts: lines.slice(-REDUCE_LIMITS.facts),
		open: [],
		done: [],
	};
}

/** 程序 Reduce 回退：把上代摘要与有序块按最新优先归一化合流，绝不抛异常。 */
export function programmaticReduce(
	notice: string,
	records: readonly SummaryRecord[],
	previousSummary: string | undefined,
	isPointer: (line: string) => boolean,
): SummaryRecord {
	const prior = previousRecordFrom(previousSummary, notice, isPointer);
	const all = prior === undefined ? records : [prior, ...records];
	const merged = mergeSummaries(all, REDUCE_LIMITS);
	return merged.notice.trim() === "" ? { ...merged, notice } : merged;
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

/** 摘要正文：归档声明、凭据、任务。路径指针由 compaction 层追加。 */
export function renderSummary(record: SummaryRecord): string {
	const lines: string[] = [];
	if (record.notice.trim() !== "") lines.push(record.notice);
	section(lines, "Facts", record.facts);
	section(lines, "Open", record.open);
	section(lines, "Done", record.done);
	return lines.join("\n");
}
