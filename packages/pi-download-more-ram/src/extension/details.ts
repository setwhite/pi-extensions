import type {
	CompactionEntry,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type { DirectoryGroup, PageRef } from "../directory/index.ts";
import { estimateTokens } from "../pages/index.ts";
import type { PreparedCompaction } from "../prewarm/index.ts";
import { isRecord } from "./text.ts";
import { KIND, VERSION } from "./types.ts";

export function detailsOf(
	previous: CompactionEntry | undefined,
	ours: boolean,
	artifact: PreparedCompaction,
	written: readonly PageRef[],
): Record<string, unknown> {
	const previousGroups = ours ? groupsOf(previous) : [];
	const previousPages = ours ? pagesOf(previous) : [];
	const indexRef =
		artifact.indexRef ?? (ours ? indexRefOf(previous) : undefined);
	return {
		kind: KIND,
		version: VERSION,
		pages: uniquePages([...previousPages, ...artifact.pages, ...written]),
		groups: artifact.detailsGroups ?? [...previousGroups, ...artifact.groups],
		...(indexRef === undefined ? {} : { indexRef }),
	};
}

export function uniquePages(pages: readonly PageRef[]): PageRef[] {
	const byPath = new Map<string, PageRef>();
	for (const page of pages) byPath.set(page.path, page);
	return [...byPath.values()].sort((left, right) => left.number - right.number);
}

export function pagesOf(entry: CompactionEntry | undefined): PageRef[] {
	const details = entry?.details;
	if (!isRecord(details) || details.kind !== KIND) return [];
	return Array.isArray(details.pages) ? (details.pages as PageRef[]) : [];
}

export function indexRefOf(
	entry: CompactionEntry | undefined,
): string | undefined {
	const details = entry?.details;
	if (!isRecord(details) || details.kind !== KIND) return undefined;
	return typeof details.indexRef === "string" ? details.indexRef : undefined;
}

export function latestCompaction(
	branch: readonly SessionEntry[],
): CompactionEntry | undefined {
	let latest: CompactionEntry | undefined;
	for (const entry of branch) {
		if (entry.type === "compaction") latest = entry;
	}
	return latest;
}

export function isOurs(entry: CompactionEntry | undefined): boolean {
	const details = entry?.details;
	return isRecord(details) && details.kind === KIND;
}

export function groupsOf(entry: CompactionEntry | undefined): DirectoryGroup[] {
	const details = entry?.details;
	if (!isRecord(details) || details.kind !== KIND) return [];
	return Array.isArray(details.groups)
		? (details.groups as DirectoryGroup[])
		: [];
}

export function pointerTokens(config: Config): number {
	const sample = config.prompt.archived
		.replaceAll("{about}", "tool output")
		.replaceAll("{path}", "/pages/leaf/p001-t1-2-abcdef12.md");
	return estimateTokens(sample);
}
