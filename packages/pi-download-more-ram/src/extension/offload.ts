import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type { PageRef } from "../directory/index.ts";
import {
	nextPageNumber,
	type PageEntry,
	planPages,
	writePage,
} from "../pages/index.ts";
import type { CompactionPlan } from "../plan/index.ts";
import type { PreparedCompaction } from "../prewarm/index.ts";
import { pagesDir } from "./paths.ts";
import { firstLine, slash } from "./text.ts";
import type { BranchView, ViewEntry, WiringOptions } from "./types.ts";

export async function writeOffloadPages(
	config: Config,
	ctx: ExtensionContext,
	options: WiringOptions,
	view: BranchView,
	artifact: PreparedCompaction,
	plan: CompactionPlan,
): Promise<{ pages: PageRef[]; replacements: Map<string, string> }> {
	const target = {
		dir: pagesDir(config, options),
		sessionId: ctx.sessionManager.getSessionId(),
		branchLeafId: ctx.sessionManager.getLeafId() ?? "default",
		prompt: config.prompt,
	};
	let next = await nextPageNumber(
		target,
		artifact.pages.map((page) => page.number),
	);
	const pages: PageRef[] = [];
	const replacements = new Map<string, string>();
	for (const edit of plan.edits) {
		const item = view.byId.get(edit.entryId);
		if (item === undefined) continue;
		const pageEntry: PageEntry = {
			index: item.rawIndex + 1,
			role: item.toolName ?? "tool",
			content: item.text,
			...(item.command === undefined ? {} : { tool: item.command }),
		};
		const [page] = planPages([{ entries: [pageEntry] }], {
			minTokens: 1,
			maxBytes: Number.MAX_SAFE_INTEGER,
			firstPage: next,
		});
		if (page === undefined) continue;
		const path = await writePage(page, target);
		pages.push({
			number: page.number,
			from: page.from,
			to: page.to,
			task: page.task,
			path,
		});
		replacements.set(
			edit.entryId,
			archivedLine(config.prompt.archived, item, path),
		);
		next = page.number + 1;
	}
	return { pages, replacements };
}

function archivedLine(template: string, item: ViewEntry, path: string): string {
	const about =
		item.command === undefined
			? `${item.toolName ?? "tool"} output`
			: firstLine(item.command);
	return template
		.replaceAll("{about}", about)
		.replaceAll("{path}", slash(path));
}
