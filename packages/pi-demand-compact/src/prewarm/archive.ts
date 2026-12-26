import {
	groupsForPages,
	hintsForIds,
	isWorkingStateLine,
	toolHintsFor,
} from "../directory/index.ts";
import type { PreparedToolFile } from "../pages/index.ts";
import { assemble } from "./assemble.ts";
import { workingMemory } from "./memory.ts";
import type { PrewarmJob } from "./types.ts";

export class InvalidOutputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvalidOutputError";
	}
}

function uniqueToolFiles(
	files: readonly PreparedToolFile[],
): PreparedToolFile[] {
	const byKey = new Map<string, PreparedToolFile>();
	for (const file of files) byKey.set(file.relPath, file);
	return [...byKey.values()];
}

function splitReply(text: string): {
	hints: string;
	memory?: string;
} {
	const lines = text.split(/\r?\n/);
	const start = lines.findIndex(isWorkingStateLine);
	if (start < 0) return { hints: text };
	return {
		hints: lines.slice(0, start).join("\n"),
		memory: lines
			.slice(start + 1)
			.join("\n")
			.trim(),
	};
}

/** 把模型输出变成冷页目录；缺提示或缺少非空工作记忆都算无效输出。 */
export async function buildArchive(job: PrewarmJob, text = "") {
	if (!job.pages.length) throw new InvalidOutputError("no pages to archive");
	const {
		maxPointerChars,
		recentUserTokens,
		recentUserTotalTokens,
		memoryTokens,
	} = job.config.index;
	const tools = job.tools ?? [];
	const reply = splitReply(text);

	const pages = job.pages;
	const entries = pages.map(({ entry }) => entry);
	const pageIds = entries.map((entry) => `p${entry.number}`);
	const parsedPageHints = hintsForIds(pageIds, reply.hints, maxPointerChars);
	const toolIds = tools.map((item) => item.listEntry.id);
	const parsedToolHints = toolHintsFor(toolIds, reply.hints, maxPointerChars);
	const missing = [
		...pageIds.filter((id) => !parsedPageHints.has(id)),
		...toolIds.filter((id) => !parsedToolHints.has(id)),
	];
	if (missing.length)
		throw new InvalidOutputError(`missing hints for ${missing.join(", ")}`);
	if (memoryTokens > 0 && !reply.memory)
		throw new InvalidOutputError(
			reply.memory === undefined
				? "missing working state section"
				: "empty working state section",
		);

	const toolHints: Record<string, string> = {};
	for (const item of tools) {
		const hint = parsedToolHints.get(item.listEntry.id);
		if (hint) toolHints[item.key] = hint;
	}
	const finalPages = job.applyToolHints
		? await job.applyToolHints(toolHints)
		: pages;
	const finalEntries = finalPages.map(({ entry }) => entry);
	const groups = groupsForPages(finalEntries, reply.hints, maxPointerChars);
	const { memory } = workingMemory(
		finalPages,
		reply.memory ?? "",
		recentUserTokens,
		recentUserTotalTokens,
		memoryTokens,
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
	};
}
