import type { InlineLimits } from "./result.ts";
import { headings } from "./sections.ts";

const PER_TERM = 4;
export const MAX_TERMS = 8;
export const MAX_TERM_LENGTH = 256;

export function matchTerms(match: string[] | undefined, raw?: boolean) {
	if (match === undefined) return;
	if (raw) throw new Error("match cannot be combined with raw mode");
	if (
		!Array.isArray(match) ||
		!match.length ||
		match.length > MAX_TERMS ||
		match.some(
			(term) =>
				typeof term !== "string" ||
				!term.trim() ||
				term.length > MAX_TERM_LENGTH,
		)
	) {
		throw new Error(
			`match requires 1–${MAX_TERMS} nonempty strings of at most ${MAX_TERM_LENGTH} characters`,
		);
	}
	return match;
}

// 窗口边界落在短数字内时往外扩，避免把 25 截成 5。
function edge(text: string, index: number, step: 1 | -1) {
	let at = Math.min(text.length, Math.max(0, index));
	for (let n = 0; n < 48 && at > 0 && at < text.length; n++) {
		if (
			!/[0-9.,:/%+-]/.test(text.charAt(at - 1)) ||
			!/[0-9.,:/%+-]/.test(text.charAt(at))
		)
			break;
		at += step;
	}
	return /[\uDC00-\uDFFF]/.test(text.charAt(at)) ? at + step : at;
}

type Range = { start: number; end: number };

/** 忽略大小写，词间空白不论换行还是空格。 */
function pattern(term: string): RegExp {
	const words = term
		.trim()
		.split(/\s+/)
		.map((word) => word.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"));
	return new RegExp(words.join("\\s+"), "giu");
}

/** 不让目录和前几次提及挤掉定义或末尾的例外条款。 */
function locations(text: string, terms: string[]): Range[][] {
	const titles = [...headings(text)];
	return terms.map((term) => {
		const all = [...text.matchAll(pattern(term))].map((hit) => ({
			start: hit.index,
			end: hit.index + hit[0].length,
		}));
		const title = titles.find(({ value }) => pattern(term).test(value));
		const titled = title && all.find(({ start }) => start >= title.index);
		const first = all[0];
		const last = all.at(-1);
		if (!first || !last) return [];
		return [...new Set([titled ?? first, first, last, ...all.slice(1)])].slice(
			0,
			PER_TERM,
		);
	});
}

function render(text: string, windows: Range[], missing: number[]) {
	const merged: Range[] = [];
	for (const { start, end } of [...windows].sort((a, b) => a.start - b.start)) {
		const prev = merged.at(-1);
		if (prev && start <= prev.end) prev.end = Math.max(prev.end, end);
		else merged.push({ start, end });
	}
	const notice = missing.length
		? `No literal match: term ${missing.join(", ")}.\n`
		: "";
	if (
		merged.length === 1 &&
		merged[0]?.start === 0 &&
		merged[0].end === text.length
	)
		return notice + text;
	return (
		notice +
		"Selected excerpts (partial):\n" +
		merged
			.map(
				({ start, end }) =>
					(start ? "…" : "") +
					text.slice(start, end) +
					(end < text.length ? "…" : ""),
			)
			.join("\n\n")
	);
}

const MAX_NO_MATCH_CHARS = 3_000;

/**
 * 没命中多半是措辞或语言不同。给出目录或开头，免得模型断言页面没有这项内容。
 * 全文已落盘时目录带行号，可以直接跳到那一节，不必从头重读。
 */
function noMatch(
	text: string,
	fits: (s: string) => boolean,
	savedLineOffset?: number,
): string {
	const notice =
		"No literal matches. The page may use other words or another language.";
	const saved = savedLineOffset !== undefined;
	const titles = [...headings(text)].map(({ number, value }) =>
		saved ? `${number + savedLineOffset} | ${value.trim()}` : value.trim(),
	);
	const start = text.slice(0, edge(text, 600, 1));
	const [label, lines] =
		titles.length >= 3
			? [
					saved
						? "Headings in the saved file (line | title); use read with offset and limit:"
						: "Headings:",
					titles,
				]
			: ["Page start:", start.split("\n")];
	let view = `${notice} ${label}`;
	if (!fits(view)) return "No literal matches.";
	for (const line of lines) {
		const next = `${view}\n${line}`;
		if (next.length > MAX_NO_MATCH_CHARS || !fits(`${next}\n…`))
			return `${view}\n…`;
		view = next;
	}
	return view;
}

/** 先为每个词留一处，再扩展上下文和补充其他命中。未命中不是换源理由。 */
export function passages(
	text: string,
	match: Iterable<string>,
	maxChars: number,
	limits?: InlineLimits,
	/** 全文会落盘时，正文首行之前的行数。 */
	savedLineOffset?: number,
) {
	const terms = [...match];
	const unique = [...new Set(terms)];
	const groups = locations(text, unique);
	const missing = terms.flatMap((term, i) =>
		groups[unique.indexOf(term)]?.length ? [] : [i + 1],
	);
	const hits = groups.filter((group) => group.length);
	const fits = (s: string) =>
		s.length <= maxChars &&
		(!limits ||
			(Buffer.byteLength(s) <= limits.maxBytes &&
				s.split("\n").length <= limits.maxLines));
	if (!hits.length) return noMatch(text, fits, savedLineOffset);
	const expand = ({ start, end }: Range, before = 160, after = 450) => ({
		start: edge(text, start - before, -1),
		end: edge(text, end + after, 1),
	});
	const all = render(
		text,
		hits.flat().map((hit) => expand(hit)),
		missing,
	);
	if (fits(all)) return all;
	// 不能直接从头截：前一词的上下文可能比后一词的证据长几个数量级。
	const chosen: Range[] = hits.flatMap(([hit]) =>
		hit ? [expand(hit, 0, 24)] : [],
	);
	if (!fits(render(text, chosen, missing))) {
		const notice =
			"Not all matches fit. Try fewer terms or a narrower match.\n";
		while (chosen.length && !fits(notice + render(text, chosen, missing)))
			chosen.pop();
		return notice + (chosen.length ? render(text, chosen, missing) : "");
	}
	for (let rank = 0; rank < PER_TERM; rank++) {
		for (const [i, group] of hits.entries()) {
			const hit = group[rank];
			if (!hit) continue;
			const slot = rank === 0 ? i : chosen.length;
			for (const window of [
				expand(hit),
				expand(hit, 40, 100),
				expand(hit, 0, 24),
			]) {
				const next = chosen.slice();
				next[slot] = window;
				if (!fits(render(text, next, missing))) continue;
				chosen[slot] = window;
				break;
			}
		}
	}
	return render(text, chosen, missing);
}
