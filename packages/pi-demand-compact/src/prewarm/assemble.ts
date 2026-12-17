import type { DirectoryGroup } from "../directory/index.ts";
import { directoryBudget, inheritSummary } from "../directory/index.ts";
import {
	estimateTokens,
	type IndexLink,
	indexNumberOf,
	indexPathFor,
	nextIndexNumber,
	pad,
	readTextFile,
} from "../pages/index.ts";
import { indexSource, overview, planIndexes, sample } from "./segments.ts";
import type { DirectorySnapshot, IndexFile, PrewarmJob } from "./types.ts";

type Assembled = Omit<DirectorySnapshot, "pages"> & {
	readonly indexes?: readonly IndexFile[];
};

export async function assemble(
	job: PrewarmJob,
	newGroups: readonly DirectoryGroup[],
): Promise<Assembled> {
	const prompts = job.config.prompt;
	const previous = job.previous;
	// 仅补热区工具提示时，不重排目录或搬运待写索引。
	if (!newGroups.length)
		return {
			summary: previous.summary,
			groups: previous.groups,
			indexRef: previous.indexRef,
			indexes: previous.pending?.indexes,
		};
	const all = previous.ours
		? [...previous.groups, ...newGroups]
		: [...newGroups];
	const inherited = inheritSummary(previous, newGroups, prompts);
	const budget = (text: string): boolean =>
		directoryBudget(text, estimateTokens, job.config.index.budgetTokens)
			.overBudget;

	const inheritedDirectory: Assembled = {
		summary: inherited,
		groups: all,
		indexRef: previous.indexRef,
		indexes: previous.pending?.indexes,
	};
	if (!budget(inherited) || all.length === 0) return inheritedDirectory;

	const previousIndex =
		previous.pending?.indexes?.at(-1)?.content ??
		(previous.indexRef === undefined
			? undefined
			: await readTextFile(previous.indexRef));
	if (previous.indexRef !== undefined && !previousIndex?.trim()) {
		// 读不到旧搬运行就不搬：宁可超预算，也不能把旧行丢在上下文外。
		return inheritedDirectory;
	}
	const foreign =
		(previous.ours ? previous.foreignSummary : previous.summary) ?? "";
	const previousNumber = indexNumberOf(previous.indexRef ?? "");
	const number = await nextIndexNumber(job.target, [
		previousNumber ?? 0,
		...(previous.pending?.indexes ?? []).map((file) => file.number),
	]);
	const body = previousIndex?.trimEnd() ?? "";
	const source = indexSource(previous.indexRef, body);
	const path = indexPathFor(job.target, number);
	const kept = [...all];
	const moved: DirectoryGroup[] = [];
	let summary = inherited;
	while (kept.length > 0 && budget(summary)) {
		const group = kept.shift();
		if (group === undefined) break;
		moved.push(group);
		summary = buildMoved(foreign, kept, moved, source.links, job, path);
	}
	return {
		summary,
		groups: kept,
		indexRef: path,
		indexes: planIndexes(job, number, source, moved),
	};
}

function buildMoved(
	foreign: string,
	kept: readonly DirectoryGroup[],
	moved: readonly DirectoryGroup[],
	links: readonly IndexLink[],
	job: PrewarmJob,
	path: string,
): string {
	const prompts = job.config.prompt;
	const parts = [...links, ...moved];
	const facts = overview(parts);
	const topics = parts.slice(0, 3).map((part) => sample(part.topic));
	const pointer: DirectoryGroup = {
		from: facts.from,
		to: facts.to,
		topic: `更早的历史：${topics.join("，")} …`,
		pointers: [
			{
				when: `早期 ${facts.count} 组（p${pad(facts.from)}-p${pad(facts.to)}）`,
				path,
			},
		],
	};
	return inheritSummary(
		{ summary: foreign, ours: false },
		[pointer, ...kept],
		prompts,
	);
}
