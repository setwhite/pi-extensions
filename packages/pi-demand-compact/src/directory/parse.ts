import { chars, firstLine, slash, truncate } from "./text.ts";
import type { DirectoryGroup, PageRef } from "./types.ts";

const HINT = /^p(\d+)\s+(\S.*)$/;
const TOOL_HINT = /^(o\d+)\s+(\S.*)$/;

export function groupsForPages(
	pages: readonly (PageRef & { hint?: string })[],
	text: string,
	maxPointerChars: number,
): DirectoryGroup[] {
	const hints = new Map<number, string>();
	const shortened = new Map<number, string>();
	for (const line of text.split(/\r?\n/)) {
		const match = HINT.exec(line.trim());
		if (match === null) continue;
		const number = Number(match[1]);
		const hint = match[2] ?? "";
		if (hints.has(number)) continue;
		if (chars(hint) <= maxPointerChars) {
			hints.set(number, hint);
		} else if (!shortened.has(number)) {
			// 超长提示只保留分隔符前的内容，后续合规的完整提示仍优先。
			const prefix = truncate(hint, maxPointerChars + 1);
			const clause = /^(.+)(?:[，；。！？;]|[,.](?=\s))/u
				.exec(prefix)?.[1]
				?.trim();
			if (clause) shortened.set(number, clause);
		}
	}

	return pages.map((page) => {
		const anchor = firstLine(page.anchors?.[0] ?? "");
		return {
			number: page.number,
			topic:
				page.hint ??
				hints.get(page.number) ??
				shortened.get(page.number) ??
				truncate(anchor || `t${page.from}–${page.to}`, maxPointerChars),
			path: slash(page.path),
		};
	});
}

/** 解析预热模型返回的大工具回读提示（o1 ...），超长时优先取完整分句。 */
export function toolHintsFor(
	ids: readonly string[],
	text: string,
	maxPointerChars: number,
): Map<string, string> {
	const wanted = new Set(ids);
	const hints = new Map<string, string>();
	const shortened = new Map<string, string>();
	for (const line of text.split(/\r?\n/)) {
		const match = TOOL_HINT.exec(line.trim());
		if (match === null) continue;
		const id = match[1] ?? "";
		if (!wanted.has(id) || hints.has(id)) continue;
		const hint = match[2] ?? "";
		if (chars(hint) <= maxPointerChars) {
			hints.set(id, hint);
		} else if (!shortened.has(id)) {
			const prefix = truncate(hint, maxPointerChars + 1);
			const clause = /^(.+)(?:[，；。！？;]|[,.](?=\s))/u
				.exec(prefix)?.[1]
				?.trim();
			if (clause) shortened.set(id, clause);
		}
	}
	const result = new Map<string, string>();
	for (const id of ids) {
		const value = hints.get(id) ?? shortened.get(id);
		if (value) result.set(id, value);
	}
	return result;
}
