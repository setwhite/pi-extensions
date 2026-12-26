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
	const toolFilesByKey = await prepareEntryToolFiles(cold, target, config);
	const turns = pageTurns(cold, toolFilesByKey, config);
	const firstPage = await nextPageNumber(
		target,
		previous.pages.map((page) => page.number),
	);
	const plans = planPages(turns, { ...config.pages, firstPage }, config.prompt);
	const pages: PrewarmPage[] = [];
	const referencedToolKeys = new Set<string>();
	for (const page of plans) {
		const file = await preparePageFile(page, target);
		for (const key of toolRelPathsIn(file.content)) {
			referencedToolKeys.add(key);
		}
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
	return {
		pages,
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

/** 工具名不能冒充会话角色。转义自身的前缀，避免两个工具写成同名。 */
function pageRole(entry: ViewEntry): string {
	if (entry.kind !== "toolResult") return entry.kind;
	const name = entry.toolName ?? "tool";
	return /^(?:user|assistant|other)$|^tool:/.test(name) ? `tool:${name}` : name;
}

/** 会话条目进页的唯一映射。 */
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
		role: pageRole(entry),
		content,
		...(entry.kind === "assistant" || toolEvidence !== undefined
			? { evidence: evidence ?? toolEvidence ?? "" }
			: {}),
		...(content === entry.pageText
			? {}
			: { sourceBounds: textBounds(entry.pageText, maxAnchorChars) }),
		...(entry.command === undefined ? {} : { tool: entry.command }),
		...(entry.exitCode === undefined ? {} : { exitCode: entry.exitCode }),
		...(entry.cancelled ? { cancelled: true } : {}),
		...(entry.truncated ? { truncated: true } : {}),
		...(entry.fullOutputPath === undefined
			? {}
			: { fullOutputPath: entry.fullOutputPath }),
		...(entry.fullOutputError === undefined
			? {}
			: { fullOutputError: entry.fullOutputError }),
	};
}

function pageTurns(
	entries: readonly ViewEntry[],
	toolFiles: ReadonlyMap<string, PreparedToolFile>,
	config: Config,
	hints?: Readonly<Record<string, string>>,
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
