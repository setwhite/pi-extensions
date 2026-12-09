import type { DirectoryGroup } from "../directory/index.ts";
import {
	directoryBudget,
	inheritSummary,
	renderDirectory,
	renderGroupLines,
} from "../directory/index.ts";
import {
	estimateTokens,
	indexPathFor,
	nextIndexNumber,
	readTextFile,
} from "../pages/index.ts";
import type { IndexFile, PrewarmJob } from "./types.ts";

type Assembled = {
	readonly summary: string;
	readonly groups: readonly DirectoryGroup[];
	readonly indexRef?: string;
	readonly file?: IndexFile;
};

export async function assemble(
	job: PrewarmJob,
	newGroups: readonly DirectoryGroup[],
): Promise<Assembled> {
	const prompts = job.config.prompt;
	const previous = job.previous;
	const all = previous.ours
		? [...previous.groups, ...newGroups]
		: [...newGroups];
	const inherited = inheritSummary(
		{
			summary: previous.summary ?? "",
			ours: previous.ours,
		},
		newGroups,
		prompts,
	);
	const budget = (text: string): boolean =>
		directoryBudget(text, estimateTokens, job.config.index.budgetTokens)
			.overBudget;

	if (!budget(inherited) || all.length === 0) {
		return {
			summary: inherited,
			groups: all,
			...(previous.indexRef === undefined
				? {}
				: { indexRef: previous.indexRef }),
		};
	}

	const previousIndex =
		previous.indexRef === undefined
			? undefined
			: await readTextFile(previous.indexRef);
	if (previous.indexRef !== undefined && previousIndex === undefined) {
		// 读不到旧搬运行就不搬：宁可超预算，也不能把旧行丢在上下文外。
		return {
			summary: inherited,
			groups: all,
			indexRef: previous.indexRef,
		};
	}
	const foreign = previous.ours ? "" : (previous.summary ?? "");
	const number = await nextIndexNumber(
		job.target,
		indexNumber(previous.indexRef),
	);
	const path = indexPathFor(job.target, number);
	const kept = [...all];
	const moved: DirectoryGroup[] = [];
	let candidate = buildMoved(foreign, kept, moved, previousIndex, job, path);
	while (kept.length > 0 && budget(candidate.summary)) {
		const group = kept.shift();
		if (group === undefined) break;
		moved.push(group);
		candidate = buildMoved(foreign, kept, moved, previousIndex, job, path);
	}
	if (moved.length === 0) {
		return {
			summary: inherited,
			groups: all,
			...(previous.indexRef === undefined
				? {}
				: { indexRef: previous.indexRef }),
		};
	}

	const content = joinLines([
		previousIndex ?? "",
		renderGroupLines(moved, prompts),
	]);
	return {
		summary: candidate.summary,
		groups: kept,
		indexRef: path,
		file: { number, content },
	};
}

function buildMoved(
	foreign: string,
	kept: readonly DirectoryGroup[],
	moved: readonly DirectoryGroup[],
	previousIndex: string | undefined,
	job: PrewarmJob,
	path: string,
): { readonly summary: string } {
	const prompts = job.config.prompt;
	const facts = indexFacts(previousIndex ?? "", moved);
	const pointer: DirectoryGroup = {
		from: facts.from,
		to: facts.to,
		topic: `更早的历史：${facts.topics.join("，")} …`,
		pointers: [
			{
				when: `早期 ${facts.count} 组（p${pad(facts.from)}-p${pad(facts.to)}）`,
				path,
			},
		],
	};
	const directory = renderDirectory([pointer, ...kept], prompts);
	return { summary: joinLines([foreign, directory]) };
}

function indexFacts(
	previous: string,
	moved: readonly DirectoryGroup[],
): {
	readonly topics: string[];
	readonly count: number;
	readonly from: number;
	readonly to: number;
} {
	const topics = previous
		.split(/\r?\n/)
		.filter((line) => line.startsWith("- "))
		.map((line) => line.slice(2).trim())
		.filter((topic) => topic !== "");
	const numbers = [...previous.matchAll(/p(\d+)-t\d+-\d+-[0-9a-f]{8}\.md/g)]
		.map((matched) => Number(matched[1]))
		.filter((number) => Number.isSafeInteger(number));
	for (const group of moved) {
		topics.push(group.topic);
		numbers.push(group.from, group.to);
	}
	const from = numbers.length === 0 ? 0 : Math.min(...numbers);
	const to = numbers.length === 0 ? 0 : Math.max(...numbers);
	return { topics, count: topics.length, from, to };
}

function indexNumber(previousIndexRef: string | undefined): number[] {
	if (previousIndexRef === undefined) return [];
	const matched = /index-(\d{3})\.md$/.exec(previousIndexRef);
	return matched?.[1] === undefined ? [] : [Number(matched[1])];
}

function joinLines(parts: readonly string[]): string {
	return parts
		.map((part) => part.trimEnd())
		.filter((part) => part !== "")
		.join("\n");
}

function pad(number: number): string {
	return String(number).padStart(3, "0");
}
