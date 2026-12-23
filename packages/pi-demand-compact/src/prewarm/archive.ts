import { groupsForPages, toolHintsFor } from "../directory/index.ts";
import { type PreparedToolFile, pad } from "../pages/index.ts";
import { assemble } from "./assemble.ts";
import { pageEvidence } from "./evidence.ts";
import { workingMemory } from "./memory.ts";
import type { PrewarmJob, Usage } from "./types.ts";

function uniqueToolFiles(
	files: readonly PreparedToolFile[],
): PreparedToolFile[] {
	const byKey = new Map<string, PreparedToolFile>();
	for (const file of files) byKey.set(file.relPath, file);
	return [...byKey.values()];
}

// One committed archive can be the product of multiple successful model calls.
export function combinedUsage(
	previous: Usage | undefined,
	current: Usage,
): Usage {
	if (!previous) return current;
	const total = { ...current, cost: { ...current.cost } };
	for (const field of ["input", "output", "cacheRead", "cacheWrite"] as const) {
		total[field] += previous[field];
		total.cost[field] += previous.cost[field];
	}
	for (const field of ["cacheWrite1h", "reasoning", "imageOutput"] as const) {
		if (previous[field] !== undefined)
			total[field] = (total[field] ?? 0) + previous[field];
	}
	total.totalTokens += previous.totalTokens;
	total.cost.total += previous.cost.total;
	if (!previous.cost.totalFromProvider) delete total.cost.totalFromProvider;
	return total;
}

// Page contents and references never depend on a model being available.
export async function buildArchive(job: PrewarmJob, text = "") {
	const { maxPointerChars, memoryTokens } = job.config.index;
	const tools = job.tools ?? [];
	const retained = job.retainedPages ?? [];
	const parsedToolHints = toolHintsFor(
		tools.map((item) => item.listEntry.id),
		text,
		maxPointerChars,
	);
	const toolHints: Record<string, string> = {};
	for (const item of tools) {
		const hint = parsedToolHints.get(item.listEntry.id);
		if (hint) toolHints[item.key] = hint;
	}
	const newPages =
		parsedToolHints.size && job.applyToolHints
			? await job.applyToolHints(toolHints)
			: job.pages;
	const pages = [...retained, ...newPages];
	const requested = pages.filter((page) => !page.hint).length;
	const entries = pages.map(({ entry }) => entry);
	const missed = new Set<number>();
	const groups = groupsForPages(
		pages.map(({ entry, hint }) => ({ ...entry, hint })),
		text,
		maxPointerChars,
		(index) => {
			missed.add(index);
			const page = pages[index];
			return (
				page &&
				pageEvidence(page.page, maxPointerChars, page.entry.anchors.at(-1))
			);
		},
	);
	const { indexes, ...directory } = await assemble(job, groups);

	const pending = [
		...(job.previous.pending?.pages ?? []),
		...pages.map((page, i) =>
			missed.has(i) && i >= retained.length
				? page
				: { ...page, hint: groups[i]?.topic },
		),
	];
	const { memory, overBudget, memoryFields } = workingMemory(
		text,
		memoryTokens,
		job.previous.memory,
		pending.flatMap(({ entry }) =>
			entry.anchors.map((text) => `p${pad(entry.number)}: ${text}`),
		),
		job.lastChange,
	);
	const pendingTools = uniqueToolFiles([
		...(job.previous.pending?.tools ?? []),
		...(job.coldToolFiles ?? []),
	]);
	const toolFiles = [
		...new Set([
			...(job.previous.toolFiles ?? []),
			...pendingTools.map((tool) => tool.relPath),
			...(job.referencedToolKeys ?? []),
		]),
	];
	const coveredTo = pending.reduce(
		(max, { entry }) => Math.max(max, entry.to),
		0,
	);
	return {
		directory: {
			...directory,
			memory,
			pages: [...job.previous.pages, ...entries],
			...(toolFiles.length > 0 ? { toolFiles } : {}),
		},
		commit: {
			pages: pending,
			target: job.target,
			...(pendingTools.length > 0 ? { tools: pendingTools } : {}),
			indexes,
		},
		coveredTo,
		stats: {
			pages: requested,
			pageHits: requested - missed.size,
			tools: tools.length,
			toolHits: parsedToolHints.size,
			overBudget,
			memoryFields,
		},
	};
}
