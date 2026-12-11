import { chars, firstLine, slash, truncate } from "./text.ts";
import type { DirectoryGroup, PageRef } from "./types.ts";

const HINT = /^p(\d+)\s+(\S.*)$/;

export function groupsForPages(
	pages: readonly PageRef[],
	text: string,
	maxPointerChars: number,
): DirectoryGroup[] {
	const hints = new Map<number, string>();
	for (const line of text.split(/\r?\n/)) {
		const match = HINT.exec(line.trim());
		if (match === null) continue;
		const number = Number(match[1]);
		const hint = match[2] ?? "";
		if (chars(hint) <= maxPointerChars && !hints.has(number)) {
			hints.set(number, hint);
		}
	}

	return pages.map((page) => {
		const hint =
			hints.get(page.number) ??
			truncate(firstLine(page.task) || "工具结果", maxPointerChars);
		return {
			from: page.number,
			to: page.number,
			topic: hint,
			pointers: [{ when: hint, path: slash(page.path) }],
		};
	});
}
