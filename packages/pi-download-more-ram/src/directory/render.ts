import { firstLine, pad, slash, truncate } from "./text.ts";
import type {
	DirectoryGroup,
	DirectoryPrompts,
	PageListEntry,
	TailUserMessage,
} from "./types.ts";

const ANCHOR_SHOWN = 3;

/** 每页一行：页号、轮次范围、anchor 与工具名。入参须按页号升序，cont 行取前一条。 */
export function renderPageList(
	pages: readonly PageListEntry[],
	maxAnchorChars: number,
): string[] {
	return pages.map((page, index) => {
		const anchors = page.anchors
			.map(firstLine)
			.filter((anchor) => anchor !== "")
			.map((anchor) => truncate(anchor, maxAnchorChars));
		const anchorPart =
			anchors.length === 0
				? continuation(page, pages[index - 1])
				: userPart(anchors);
		const tools = [...new Set(page.tools.filter((tool) => tool !== ""))];
		const toolPart = tools.length === 0 ? "" : `  tools: ${tools.join(", ")}`;
		return `p${pad(page.number)}  t${page.from}-${page.to}  ${anchorPart}${toolPart}`;
	});
}

function continuation(
	page: PageListEntry,
	previous: PageListEntry | undefined,
): string {
	const previousNumber = previous?.number ?? page.number - 1;
	const task = firstLine(page.task);
	const bracket = task === "" ? "" : `[${task}]`;
	return previousNumber > 0
		? `cont. p${pad(previousNumber)}${task === "" ? "" : ` ${bracket}`}`
		: bracket;
}

function userPart(anchors: readonly string[]): string {
	const shown = anchors.slice(0, ANCHOR_SHOWN).join("; ");
	const omitted = anchors.length - ANCHOR_SHOWN;
	return omitted > 0 ? `u: ${shown} +${omitted}` : `u: ${shown}`;
}

/** 尾部指令：页清单夹在固定头与固定输出契约之间。 */
export function buildTailInstruction(pageLines: readonly string[]): string {
	return [
		"Pages:",
		...pageLines,
		"",
		"For each listed page, write a short hint for what to look up in it.",
		"Output one line per page: <page> <hint>",
		"Use only the listed page numbers. No paths or explanations.",
	].join("\n");
}

/** 复用前缀：原数组逐字节不变，只在末尾追加一条 user。 */
export function withTailInstruction<T>(
	messages: readonly T[],
	instruction: string,
	timestamp: number,
): [...T[], TailUserMessage] {
	return [...messages, { role: "user", content: instruction, timestamp }];
}

/** 两行式：一行主题，若干行指针。组行不带页号与 token 数。 */
export function renderDirectory(
	groups: readonly DirectoryGroup[],
	prompts: DirectoryPrompts,
): string {
	const body = renderGroupLines(groups, prompts);
	return body === "" ? "" : `${prompts.pagesHeader}\n${body}`;
}

/** 只渲染组行，不含 ## Pages；搬运文件与目录正文共用。 */
export function renderGroupLines(
	groups: readonly DirectoryGroup[],
	prompts: DirectoryPrompts,
): string {
	const lines: string[] = [];
	for (const group of groups) {
		lines.push(`- ${group.topic}`);
		for (const pointer of group.pointers) {
			lines.push(
				`  ${prompts.pointer
					.replaceAll("{topic}", pointer.when)
					.replaceAll("{path}", slash(pointer.path))}`,
			);
		}
	}
	return lines.join("\n");
}

/**
 * 本扩展的旧摘要已是目录：只追加新组，不重复 ## Pages。
 * 其他写入者的旧摘要保持原样当前缀，再另起一份目录。
 */
export function inheritSummary(
	previous: { readonly summary: string; readonly ours: boolean } | undefined,
	groups: readonly DirectoryGroup[],
	prompts: DirectoryPrompts,
): string {
	const directory = renderDirectory(groups, prompts);
	if (previous === undefined) return directory;
	if (directory === "" || previous.summary === "") return directory;
	const separator = previous.summary.endsWith("\n") ? "" : "\n";
	if (previous.ours) {
		return `${previous.summary}${separator}${renderGroupLines(groups, prompts)}`;
	}
	return `${previous.summary}${separator}\n${directory}`;
}

export function directoryBudget(
	text: string,
	estimate: (text: string) => number,
	budgetTokens: number,
): { readonly tokens: number; readonly overBudget: boolean } {
	const tokens = estimate(text);
	return { tokens, overBudget: tokens > budgetTokens };
}
