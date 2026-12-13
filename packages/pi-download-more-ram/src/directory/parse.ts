import { chars, firstLine, slash, truncate } from "./text.ts";
import type { DirectoryGroup, PageRef } from "./types.ts";

const HINT = /^p(\d+)\s+(\S.*)$/;

export function groupsForPages(
	pages: readonly (PageRef & { cues: readonly string[]; hint?: string })[],
	text: string,
	maxPointerChars: number,
): DirectoryGroup[] {
	const hints = new Map<number, string>();
	const sources = new Map(pages.map((page) => [page.number, page.cues]));
	for (const line of text.split(/\r?\n/)) {
		const match = HINT.exec(line.trim());
		if (match === null) continue;
		const number = Number(match[1]);
		const hint = match[2] ?? "";
		const cues = sources.get(number);
		const spans = hint.split(" | ");
		if (
			cues &&
			chars(hint) <= maxPointerChars &&
			!hints.has(number) &&
			spans.length <= 2 &&
			spans.every(
				(span) => span.trim() && cues.some((cue) => cue.includes(span)),
			)
		) {
			hints.set(number, hint);
		}
	}

	return pages.map((page) => {
		const hint =
			page.hint ??
			hints.get(page.number) ??
			truncate(
				page.cues.slice(0, 2).join(" | ") || `t${page.from}–${page.to}`,
				maxPointerChars,
			);
		const task = firstLine(page.task);
		return {
			number: page.number,
			topic: hint,
			path: slash(page.path),
			...(task ? { task } : {}),
		};
	});
}
