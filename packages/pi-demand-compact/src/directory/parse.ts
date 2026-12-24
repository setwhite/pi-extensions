import { chars, firstLine, slash, truncate } from "./text.ts";
import type { DirectoryGroup, PageRef } from "./types.ts";

const HINT =
	/^(?:(?:[-*+]|\d+[.)])\s+)?(`?)([po]\d+)\1(?:\s*[:：]\s*|\s+)(\S.*)$/;

/** 工具信封独占行的包装标签，例如 codemode 的 console 输出块。 */
export function isEnvelopeLine(line: string): boolean {
	const trimmed = line.trim();
	return trimmed === "<console_output>" || trimmed === "</console_output>";
}

export function groupsForPages(
	pages: readonly (PageRef & { hint?: string })[],
	text: string,
	maxPointerChars: number,
	onMissing?: (index: number) => string | undefined,
): DirectoryGroup[] {
	const hints = hintsFor(
		pages.map((page) => `p${page.number}`),
		text,
		maxPointerChars,
	);
	return pages.map((page, index) => {
		const anchor = firstLine(page.anchors?.[0] ?? "");
		return {
			number: page.number,
			topic:
				page.hint ??
				hints.get(`p${page.number}`) ??
				truncate(
					onMissing?.(index) || anchor || `t${page.from}–${page.to}`,
					maxPointerChars,
				),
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
	return hintsFor(ids, text, maxPointerChars);
}

export function hintsForIds(
	ids: readonly string[],
	text: string,
	maxPointerChars: number,
): Map<string, string> {
	return hintsFor(ids, text, maxPointerChars);
}

function hintsFor(
	ids: readonly string[],
	text: string,
	maxPointerChars: number,
): Map<string, string> {
	const wanted = new Set(ids);
	const hints = new Map<string, string>();
	const shortened = new Map<string, string>();
	for (const line of text.split(/\r?\n/)) {
		const match = HINT.exec(line.trim());
		if (!match?.[2] || !match[3]) continue;
		const id = match[2].replace(/^p0+(?=\d)/, "p");
		if (!wanted.has(id) || hints.has(id)) continue;
		const hint = match[3];
		if (/^[:：]+$/.test(hint) || isEnvelopeLine(hint)) continue;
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
