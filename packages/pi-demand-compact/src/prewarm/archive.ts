import {
	groupsForPages,
	hintsForIds,
	toolHintsFor,
} from "../directory/index.ts";
import { type PreparedToolFile, pad } from "../pages/index.ts";
import { assemble } from "./assemble.ts";
import { workingMemory } from "./memory.ts";
import type { PrewarmJob } from "./types.ts";

export class InvalidOutputError extends Error {
	readonly correction: string;
	constructor(message: string) {
		super(message);
		this.name = "InvalidOutputError";
		this.correction = message;
	}
}

function uniqueToolFiles(
	files: readonly PreparedToolFile[],
): PreparedToolFile[] {
	const byKey = new Map<string, PreparedToolFile>();
	for (const file of files) byKey.set(file.relPath, file);
	return [...byKey.values()];
}

/** 把模型输出变成冷页目录；缺少任一清单 ID 的提示都算无效输出。 */
export async function buildArchive(job: PrewarmJob, text = "") {
	if (!job.pages.length) throw new InvalidOutputError("no pages to archive");
	const { maxPointerChars, memoryTokens } = job.config.index;
	const tools = job.tools ?? [];

	const pages = job.pages;
	const entries = pages.map(({ entry }) => entry);
	const pageIds = entries.map((entry) => `p${entry.number}`);
	const parsedPageHints = hintsForIds(pageIds, text, maxPointerChars);
	const toolIds = tools.map((item) => item.listEntry.id);
	const parsedToolHints = toolHintsFor(toolIds, text, maxPointerChars);
	const missing = [
		...pageIds.filter((id) => !parsedPageHints.has(id)),
		...toolIds.filter((id) => !parsedToolHints.has(id)),
	];
	if (missing.length) {
		throw new InvalidOutputError(
			`missing hints for ${missing.slice(0, 8).join(", ")}`,
		);
	}

	const toolHints: Record<string, string> = {};
	for (const item of tools) {
		const hint = parsedToolHints.get(item.listEntry.id);
		if (hint) toolHints[item.key] = hint;
	}
	const finalPages = job.applyToolHints
		? await job.applyToolHints(toolHints)
		: pages;
	const finalEntries = finalPages.map(({ entry }) => entry);
	const groups = groupsForPages(finalEntries, text, maxPointerChars);
	const { memory, overBudget, memoryFields } = workingMemory(
		text,
		memoryTokens,
		job.previous.memory,
		finalPages.flatMap(({ entry }) =>
			entry.anchors.map((text) => `p${pad(entry.number)}: ${text}`),
		),
		job.lastChange,
	);
	const { indexes, ...directory } = await assemble(job, groups);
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
	const coveredTo = finalPages.reduce(
		(max, { entry }) => Math.max(max, entry.to),
		0,
	);
	return {
		cutIndex: job.cutIndex,
		directory: {
			...directory,
			memory,
			pages: [...job.previous.pages, ...finalEntries],
			...(toolFiles.length > 0 ? { toolFiles } : {}),
		},
		commit: {
			pages: finalPages,
			target: job.target,
			...(pendingTools.length > 0 ? { tools: pendingTools } : {}),
			indexes,
		},
		coveredTo,
		stats: {
			pages: finalPages.length,
			pageHits: finalPages.length,
			tools: tools.length,
			toolHits: parsedToolHints.size,
			overBudget,
			memoryFields,
		},
	};
}
