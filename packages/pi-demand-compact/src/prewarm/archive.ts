import { groupsForPages, toolHintsFor } from "../directory/index.ts";
import { type PreparedToolFile, pad } from "../pages/index.ts";
import { assemble } from "./assemble.ts";
import { pageEvidence } from "./evidence.ts";
import { workingMemory } from "./memory.ts";
import type { PrewarmJob } from "./types.ts";

function uniqueToolFiles(
	files: readonly PreparedToolFile[],
): PreparedToolFile[] {
	const byKey = new Map<string, PreparedToolFile>();
	for (const file of files) byKey.set(file.relPath, file);
	return [...byKey.values()];
}

// Page contents and references never depend on a model being available.
export async function buildArchive(job: PrewarmJob, text = "") {
	const { maxPointerChars, memoryTokens } = job.config.index;
	const tools = job.tools ?? [];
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
	const pages =
		parsedToolHints.size && job.applyToolHints
			? await job.applyToolHints(toolHints)
			: job.pages;
	const entries = pages.map(({ entry }) => entry);
	const missed = new Set<number>();
	const groups = groupsForPages(entries, text, maxPointerChars, (index) => {
		missed.add(index);
		const page = pages[index];
		return (
			page &&
			pageEvidence(page.page, maxPointerChars, page.entry.anchors.at(-1))
		);
	});
	const { indexes, ...directory } = await assemble(job, groups);

	const { memory, overBudget, memoryFields } = workingMemory(
		text,
		memoryTokens,
		job.previous.memory,
		pages.flatMap(({ entry }) =>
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
	const coveredTo = pages.reduce(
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
			pages,
			target: job.target,
			...(pendingTools.length > 0 ? { tools: pendingTools } : {}),
			indexes,
		},
		coveredTo,
		stats: {
			pages: pages.length,
			pageHits: pages.length - missed.size,
			tools: tools.length,
			toolHits: parsedToolHints.size,
			overBudget,
			memoryFields,
		},
	};
}
