import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { DirectoryGroup, PageRef } from "../directory/index.ts";
import { pageNamesIn, toolRelPathsIn } from "../pages/index.ts";
import type { DirectorySnapshot, PreviousDirectory } from "../prewarm/index.ts";
import { contentText, isRecord } from "./text.ts";
import { KIND, VERSION } from "./types.ts";

const LEGACY_DETAILS_KIND = "pi-download-more-ram";

export function ownDetails(details: unknown) {
	return isRecord(details) &&
		(details.kind === KIND || details.kind === LEGACY_DETAILS_KIND)
		? details
		: undefined;
}

function previousDirectory(branch: readonly SessionEntry[]): PreviousDirectory {
	const latest = branch.findLast((entry) => entry.type === "compaction");
	const details = ownDetails(latest?.details);
	const memory =
		typeof details?.memory === "string" ? details.memory : undefined;
	const summary = latest?.summary ?? "";
	const offset = memory ? memoryOffset(branch, summary) : 0;
	return {
		ours: details !== undefined,
		summary:
			memory && summary.startsWith(`${memory}\n\n`, offset)
				? summary.slice(0, offset) + summary.slice(offset + memory.length + 2)
				: summary,
		memory,
		pages: Array.isArray(details?.pages) ? (details.pages as PageRef[]) : [],
		groups: Array.isArray(details?.groups)
			? (details.groups as DirectoryGroup[])
			: [],
		indexRef:
			typeof details?.indexRef === "string" ? details.indexRef : undefined,
		...(Array.isArray(details?.toolFiles)
			? {
					toolFiles: details.toolFiles.filter(
						(item): item is string => typeof item === "string",
					),
				}
			: {}),
	};
}

/** 清理时要保护所有分支和还未写入会话的压缩草稿。 */
export function* referencedPaths(
	entries: readonly SessionEntry[],
	draft: ReturnType<typeof detailsOf>,
): Iterable<string> {
	yield* directoryPaths(draft);
	for (const entry of entries) {
		// 宿主的 context_edit 也可能独立引用归档文件。
		if (entry.type === "context_edit" && entry.replacement !== null) {
			const text = contentText(entry.replacement.content);
			yield* pageNamesIn(text);
			yield* toolRelPathsIn(text);
		}
		if (entry.type !== "compaction") continue;
		const details = ownDetails(entry.details);
		if (details) yield* directoryPaths(details);
	}
}

function* directoryPaths(details: Record<string, unknown>): Iterable<string> {
	// 旧记录格式不完整时宁可跳过清理，不能把无法确认的引用视为空。
	if (!Array.isArray(details.pages))
		throw new Error("missing archive page list");
	for (const page of details.pages) {
		if (!isRecord(page) || typeof page.path !== "string")
			throw new Error("invalid archive page");
		yield page.path;
	}
	if (Array.isArray(details.groups)) {
		for (const group of details.groups) {
			if ("number" in group) {
				yield group.path;
			} else {
				for (const pointer of group.pointers) yield pointer.path;
			}
		}
	}
	if (typeof details.indexRef === "string") yield details.indexRef;
	if (Array.isArray(details.toolFiles)) {
		for (const item of details.toolFiles) {
			if (typeof item === "string") yield item;
		}
	}
}

export function prewarmDirectory(
	branch: readonly SessionEntry[],
): PreviousDirectory {
	const previous = previousDirectory(branch);
	return {
		...previous,
		foreignSummary: previous.ours
			? retainedForeignSummary(branch, previous.summary)
			: undefined,
	};
}

/** 原生摘要原样留在最前面，工作记忆与不可变的目录分开。 */
export function summaryOf(
	branch: readonly SessionEntry[],
	directory: DirectorySnapshot,
): string {
	const { memory, summary } = directory;
	if (!memory) return summary;
	const offset = memoryOffset(branch, summary);
	return `${summary.slice(0, offset)}${memory}\n\n${summary.slice(offset)}`;
}

function memoryOffset(
	branch: readonly SessionEntry[],
	summary: string,
): number {
	const foreign = retainedForeignSummary(branch, summary);
	return foreign ? foreign.length + (foreign.endsWith("\n") ? 0 : 1) : 0;
}

export function detailsOf({
	pages,
	groups,
	indexRef,
	memory,
	requests,
	toolFiles,
}: DirectorySnapshot) {
	return {
		kind: KIND,
		version: VERSION,
		pages: uniquePages(pages),
		groups,
		...(indexRef === undefined ? {} : { indexRef }),
		...(memory ? { memory } : {}),
		...(requests?.length ? { requests } : {}),
		...(toolFiles?.length ? { toolFiles } : {}),
	};
}

/** 仅取上次已展示的用户原文。遇到后续编辑就停在其后，避免复活被替换的旧约束。 */
export function* earlierRequests(branch: readonly SessionEntry[]) {
	const pos = branch.findLastIndex((entry) => entry.type === "compaction");
	const latest = branch[pos];
	if (latest?.type !== "compaction") return;
	const details = ownDetails(latest.details);
	const memory = details?.memory;
	if (
		typeof memory !== "string" ||
		!Array.isArray(details?.requests) ||
		!latest.summary.startsWith(
			`${memory}\n\n`,
			memoryOffset(branch, latest.summary),
		)
	)
		return;
	const edited = new Set<string>();
	for (const entry of branch.slice(pos + 1))
		if (entry.type === "context_edit") edited.add(entry.targetId);
	let limit = memory.length;
	for (const range of details.requests.toReversed()) {
		if (!isRecord(range)) return;
		const { index, start, end } = range;
		if (
			typeof index !== "number" ||
			!Number.isSafeInteger(index) ||
			index < 1 ||
			index > pos ||
			typeof start !== "number" ||
			!Number.isSafeInteger(start) ||
			start < 0 ||
			typeof end !== "number" ||
			!Number.isSafeInteger(end) ||
			end <= start ||
			end > limit
		)
			return;
		const source = branch[index - 1];
		if (
			source?.type !== "message" ||
			source.message.role !== "user" ||
			edited.has(source.id)
		)
			return;
		yield { index, text: memory.slice(start, end) };
		limit = start;
	}
}

function uniquePages(pages: readonly PageRef[]): PageRef[] {
	const byPath = new Map<string, PageRef>();
	for (const page of pages) byPath.set(page.path, page);
	return [...byPath.values()].sort((left, right) => left.number - right.number);
}

function retainedForeignSummary(
	branch: readonly SessionEntry[],
	summary: string,
): string | undefined {
	if (!summary) return undefined;
	const entry = branch.findLast(
		(item) => item.type === "compaction" && !ownDetails(item.details),
	);
	if (entry?.type !== "compaction" || entry.summary === "") return undefined;
	const original = entry.summary;
	const separator = original.endsWith("\n") ? "" : "\n";
	if (summary.startsWith(`${original}${separator}`)) return original;

	// 旧版搬运会裁掉末尾空白。只继承仍留在当前摘要里的原生段落。
	const trimmed = original.trimEnd();
	return trimmed !== "" && summary.startsWith(`${trimmed}\n`)
		? original
		: undefined;
}
