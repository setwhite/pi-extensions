import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { LEGACY_NAME } from "../config/index.ts";
import {
	type DirectoryGroup,
	inheritSummary,
	type PageRef,
} from "../directory/index.ts";
import { pageNamesIn, toolRelPathsIn } from "../pages/index.ts";
import type {
	CompactionInput,
	DirectorySnapshot,
	PreviousDirectory,
	PrewarmResult,
} from "../prewarm/index.ts";
import { contentText, type Snapshot } from "./project.ts";
import { isRecord } from "./text.ts";
import { KIND, type PreparedCompaction, VERSION } from "./types.ts";

export function ownDetails(details: unknown) {
	return isRecord(details) &&
		(details.kind === KIND || details.kind === LEGACY_NAME)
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

/** 清理时不能只看当前分支。刚生成的草稿或一级换出清单还不在宿主会话中。 */
export function* referencedPaths(
	entries: readonly SessionEntry[],
	draft?: ReturnType<typeof detailsOf>,
	extraToolFiles: readonly string[] = [],
): Iterable<string> {
	if (draft) yield* directoryPaths(draft);
	for (const key of extraToolFiles) yield key;
	for (const entry of entries) {
		// 宿主先持久化替换指针，再追加压缩记录。中断或一级换出时只有前者。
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

/** 宿主只存已提交的目录；连续预热时，上一份待写产物比它更新。 */
export function prewarmDirectory(
	branch: readonly SessionEntry[],
	base: PrewarmResult | undefined,
): PreviousDirectory {
	const previous = base
		? {
				...base.directory,
				ours: true,
				pending: base.commit,
				toolHints: base.toolHints,
			}
		: previousDirectory(branch);
	return {
		...previous,
		foreignSummary: previous.ours
			? retainedForeignSummary(branch, previous.summary)
			: undefined,
	};
}

/** 兼容固定产物只传新增组的调用方式；真实预热不走这条路径。 */
export function fromPrepared(
	{ branch, config }: Snapshot,
	input: PreparedCompaction | undefined,
): CompactionInput | undefined {
	if (!input?.pages.length || !input.groups.length) return undefined;
	const previous = previousDirectory(branch);
	const summary =
		input.summary ?? inheritSummary(previous, input.groups, config.prompt);
	return {
		directory: {
			summary,
			pages: uniquePages([...previous.pages, ...input.pages]),
			groups: input.detailsGroups ?? [...previous.groups, ...input.groups],
			indexRef: input.indexRef ?? previous.indexRef,
		},
		commit: input.commit,
		coveredTo: input.coveredTo,
		usage: input.usage?.usage,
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

export function detailsOf(
	{ pages, groups, indexRef, memory, toolFiles }: DirectorySnapshot,
	written: readonly PageRef[],
	extraToolFiles: readonly string[] = [],
) {
	const allTools = [...new Set([...(toolFiles ?? []), ...extraToolFiles])];
	return {
		kind: KIND,
		version: VERSION,
		pages: uniquePages([...pages, ...written]),
		groups,
		...(indexRef === undefined ? {} : { indexRef }),
		...(memory ? { memory } : {}),
		...(allTools.length > 0 ? { toolFiles: allTools } : {}),
	};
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
