import type {
	ExtensionContext,
	SessionBoundaryDraft,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type { PageRef } from "../directory/index.ts";
import {
	estimateTokens,
	nextPageNumber,
	planPages,
	writePage,
} from "../pages/index.ts";
import type { CompactionPlan } from "../plan/index.ts";
import { pageEntryOf } from "./page.ts";
import { pageTarget } from "./paths.ts";
import type { Snapshot } from "./project.ts";
import { firstLine, slash } from "./text.ts";
import type { WiringOptions } from "./types.ts";

export function estimatePointerTokens(
	config: Config,
	samplePath: string,
): number {
	return estimateTokens(
		archivedLine(config.prompt.archived, "tool output", samplePath),
	);
}

export async function writeOffloadPages(
	ctx: ExtensionContext,
	options: WiringOptions,
	snapshot: Snapshot,
	archived: readonly PageRef[],
	plan: CompactionPlan,
): Promise<{ pages: PageRef[]; edits: SessionBoundaryDraft[] }> {
	if (plan.edits.length === 0) return { pages: [], edits: [] };
	const { config, entries } = snapshot;
	const byId = new Map(entries.map((entry) => [entry.id, entry]));
	const target = pageTarget(config, ctx, options);
	let next = await nextPageNumber(
		target,
		archived.map((page) => page.number),
	);
	const pages: PageRef[] = [];
	const edits: SessionBoundaryDraft[] = [];
	for (const edit of plan.edits) {
		const item = byId.get(edit.entryId);
		if (item === undefined) {
			throw new Error(`missing source entry for offload: ${edit.entryId}`);
		}
		const [page] = planPages([{ entries: [pageEntryOf(item)] }], {
			minTokens: 1,
			maxBytes: Number.MAX_SAFE_INTEGER,
			firstPage: next,
		});
		if (page === undefined) {
			throw new Error(`could not plan offload page for: ${edit.entryId}`);
		}
		const path = await writePage(page, target);
		pages.push({
			number: page.number,
			from: page.from,
			to: page.to,
			task: page.task,
			path,
		});
		const about =
			item.command === undefined
				? `${item.toolName ?? "tool"} output`
				: firstLine(item.command);
		edits.push({
			type: "context_edit",
			targetId: edit.entryId,
			replacement: {
				content: [
					{
						type: "text",
						text: archivedLine(config.prompt.archived, about, path),
					},
				],
			},
		});
		next = page.number + 1;
	}
	return { pages, edits };
}

function archivedLine(template: string, about: string, path: string): string {
	return template
		.replaceAll("{about}", about)
		.replaceAll("{path}", slash(path));
}
