import type { Config } from "../config/index.ts";
import {
	nextPageNumber,
	type PageEntry,
	type PageTurn,
	type PageWriteTarget,
	type PreparedToolFile,
	pageMarkers,
	planPages,
	preparePageFile,
	toolRelPathsIn,
} from "../pages/index.ts";
import { cutPoints } from "../plan/index.ts";
import {
	evidenceLine,
	type PreviousDirectory,
	type PrewarmPage,
	textBounds,
} from "../prewarm/index.ts";
import { isRecord } from "./text.ts";
import { prepareEntryToolFiles, renderColdEntryText } from "./tools.ts";
import type { ViewEntry } from "./types.ts";

export async function planPrewarmPages(
	cold: readonly ViewEntry[],
	previous: PreviousDirectory,
	target: PageWriteTarget,
	config: Config,
) {
	const pending = previous.pending?.pages ?? [];
	const tail = pending.at(-1);
	const reopen = tail && tail.page.tokens < config.pages.minTokens;
	const toolFilesByKey = await prepareEntryToolFiles(cold, target, config);
	const turns = pageTurns(cold, toolFilesByKey, config, previous.toolHints);
	if (reopen) turns.unshift(...tail.page.turns);
	const firstPage = reopen
		? tail.page.number
		: await nextPageNumber(
				target,
				previous.pages.map((page) => page.number),
			);
	const plans = planPages(
		turns,
		{ ...config.pages, firstPage },
		config.prompt,
		(reopen ? pending.at(-2) : tail)?.page.task,
	);
	const pages: PrewarmPage[] = [];
	const referencedToolKeys = new Set<string>();
	for (const page of plans) {
		const file = await preparePageFile(page, target);
		for (const key of toolRelPathsIn(file.content)) {
			referencedToolKeys.add(key);
		}
		if (reopen && file.path === tail.entry.path) continue;
		pages.push({
			page,
			file,
			entry: {
				number: page.number,
				from: page.from,
				to: page.to,
				task: page.task,
				...pageMarkers(
					page.turns.flatMap((turn) => turn.entries),
					config.index.maxAnchorChars,
				),
				path: file.path,
			},
		});
	}
	// 一旦尾页指纹改变，旧索引也可能已包含该路径。用已提交目录和待写页重建，不能只改末行。
	const replaced = reopen && pages[0]?.entry.number === tail.page.number;
	return {
		pages,
		replaced,
		coldToolFiles: [...toolFilesByKey.values()],
		referencedToolKeys: [...referencedToolKeys],
		applyToolHints: async (hints: Readonly<Record<string, string>>) => {
			const replacements = new Map(
				pageTurns(cold, toolFilesByKey, config, hints)
					.flatMap((turn) => turn.entries)
					.filter((entry) => entry.sourceBounds)
					.map((entry) => [entry.index, entry]),
			);
			return Promise.all(
				pages.map((planned) => finalizePage(planned, replacements, config)),
			);
		},
	};
}

// 模型已按原分卷写提示。只能替换完整条目，变长后若需要重新分卷则沿用原指针。
async function finalizePage(
	planned: PrewarmPage,
	replacements: ReadonlyMap<number, PageEntry>,
	config: Config,
): Promise<PrewarmPage> {
	if (!("file" in planned)) return planned;
	let changed = false;
	const turns = planned.page.turns.map((turn) => ({
		entries: turn.entries.map((entry) => {
			const next = entry.part ? undefined : replacements.get(entry.index);
			if (!next || next.content === entry.content) return entry;
			changed = true;
			return next;
		}),
	}));
	if (!changed) return planned;
	const [page, overflow] = planPages(
		turns,
		{ ...config.pages, firstPage: planned.page.number },
		config.prompt,
		planned.page.task,
	);
	if (!page || overflow) return planned;
	const file = await preparePageFile(page, planned.file.target);
	return { page, file, entry: { ...planned.entry, path: file.path } };
}

/** 会话条目进页的唯一映射：工具结果用工具名，其余用条目种类。 */
function pageEntryOf(
	entry: ViewEntry,
	{ content, toolEvidence }: ReturnType<typeof renderColdEntryText>,
	{ maxAnchorChars, maxPointerChars }: Config["index"],
): PageEntry {
	const note = entry.assistantContent?.findLast(
		(block) => isRecord(block) && block.type === "text",
	);
	const evidence =
		isRecord(note) && typeof note.text === "string"
			? evidenceLine(note.text, maxPointerChars)
			: undefined;
	return {
		index: entry.rawIndex + 1,
		role: entry.kind === "toolResult" ? (entry.toolName ?? "tool") : entry.kind,
		content,
		...(entry.kind === "assistant" || toolEvidence !== undefined
			? { evidence: evidence ?? toolEvidence ?? "" }
			: {}),
		...(content === entry.pageText
			? {}
			: { sourceBounds: textBounds(entry.pageText, maxAnchorChars) }),
		...(entry.command === undefined ? {} : { tool: entry.command }),
	};
}

function pageTurns(
	entries: readonly ViewEntry[],
	toolFiles: ReadonlyMap<string, PreparedToolFile>,
	config: Config,
	hints: PreviousDirectory["toolHints"],
): PageTurn[] {
	const ends = cutPoints(entries);
	ends.push(entries.length);
	let start = 0;
	return ends.map((end) => {
		const turn = {
			entries: entries
				.slice(start, end)
				.filter(
					(entry) => entry.kind !== "other" || entry.pageText.trim() !== "",
				)
				.map((entry) =>
					pageEntryOf(
						entry,
						renderColdEntryText(entry, toolFiles, config, hints),
						config.index,
					),
				),
		};
		start = end;
		return turn;
	});
}
