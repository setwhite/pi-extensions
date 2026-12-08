import type { ArchivedPage } from "../cold-page/index.ts";
import type { Config } from "../config/index.ts";
import type { CompactionPlan } from "./plan.ts";
import { formatPath, renderPages } from "./pointer.ts";

/** 一条 context_edit 候选：把热区里的超大工具输出换成摘要加本地路径。 */
export interface DraftEdit {
	targetId: string;
	replacement: string;
}

/**
 * 本次压缩落盘的全部冷页：目录、结构化索引与按条目查。
 * details 是索引 SSOT，摘要里的指针只是它的投影。
 */
export interface PageIndex {
	directory: string;
	pages: readonly ArchivedPage[];
	byEntry: ReadonlyMap<string, ArchivedPage>;
}

export interface DraftInput {
	config: Config;
	plan: CompactionPlan;
	/** 切点前摘要正文，由 summary 模块产出；指针由本模块追加。 */
	summary: string;
	/** 本次落盘结果：指针与 context_edit 的路径都只取这里。 */
	pages: PageIndex;
	/** 条目 ID → 替换时写进上下文的一句摘要；缺省按规模给通用说明。 */
	notes?: ReadonlyMap<string, string>;
	/** git status 快照，仅在 guidance.includeGitStatus 为真时写进摘要。 */
	gitStatus?: string;
}

/** 交给 extension 提交的结构：不填 tokensBefore，不带 continue。 */
export interface CompactionDraft {
	summary: string;
	firstKeptEntryId: string;
	contextEdits: readonly DraftEdit[];
	details: { directory: string; pages: ArchivedPage[] };
}

/** 替换文本：一句摘要加一行本地路径，模型回读只认这个路径。空白 note 等于没给。 */
function replacementFor(
	note: string | undefined,
	path: string,
	tokens: number,
): string {
	const trimmed = note?.trim() ?? "";
	const head =
		trimmed === "" ? `Tool output archived (${tokens} tokens).` : trimmed;
	return `${head}\nRaw output: ${formatPath(path)}`;
}

/** 缺冷页就不许替换：换掉原文又不给路径等于把这段历史删掉。 */
function pagePath(pages: PageIndex, entryId: string): string {
	const page = pages.byEntry.get(entryId);
	if (page === undefined) {
		throw new Error(`compaction draft: no cold page for ${entryId}`);
	}
	return page.path;
}

function gitBlock(config: Config, gitStatus: string | undefined): string {
	if (!config.guidance.includeGitStatus) return "";
	const snapshot = gitStatus?.trim();
	if (snapshot === undefined || snapshot === "") return "";
	return `## Git status\n\n${snapshot}`;
}

/** 拼装 compaction draft：宿主的 tokensBefore 由 appendCompaction 自己算，这里不填。 */
export function buildDraft(input: DraftInput): CompactionDraft {
	const contextEdits = input.plan.edits.map((edit) => ({
		targetId: edit.entryId,
		replacement: replacementFor(
			input.notes?.get(edit.entryId),
			pagePath(input.pages, edit.entryId),
			edit.tokens,
		),
	}));
	const pages =
		input.pages.pages.length === 0
			? ""
			: renderPages(
					input.pages.pages,
					input.pages.directory,
					input.config.guidance.referenceTemplate,
				).join("\n");
	const summary = [
		input.summary.trim(),
		pages,
		gitBlock(input.config, input.gitStatus),
	]
		.filter((part) => part !== "")
		.join("\n\n");

	return {
		summary,
		firstKeptEntryId: input.plan.firstKeptEntryId,
		contextEdits,
		details: {
			directory: input.pages.directory,
			pages: [...input.pages.pages],
		},
	};
}
