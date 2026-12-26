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

/** 不让目录和前几次提及挤掉定义或末尾的例外条款。 */
function locations(text: string, terms: string[]) {
	const titles = new Map<string, number>();
	for (const { index, value } of headings(text)) {
		for (const term of terms) {
			if (titles.has(term)) continue;
			const pos = value.indexOf(term);
			if (pos >= 0) titles.set(term, index + pos);
		}
		if (titles.size === terms.length) break;
	}
	return terms.map((term) => {
		const first = text.indexOf(term);
		if (first < 0) return [];
		const starts = new Set([
			titles.get(term) ?? first,
			first,
			text.lastIndexOf(term),
		]);
		let at = first;
		while (starts.size < PER_TERM) {
			at = text.indexOf(term, at + term.length);
			if (at < 0) break;
			starts.add(at);
		}
		return [...starts].map((start) => ({ start, end: start + term.length }));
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

/** 先为每个词留一处，再扩展上下文和补充其他命中。未命中不是换源理由。 */
export function passages(
	text: string,
	match: Iterable<string>,
	maxChars: number,
	limits?: InlineLimits,
) {
	const terms = [...match];
	const unique = [...new Set(terms)];
	const groups = locations(text, unique);
	const missing = terms.flatMap((term, i) =>
		groups[unique.indexOf(term)]?.length ? [] : [i + 1],
	);
	const hits = groups.filter((group) => group.length);
	if (!hits.length) return "No literal matches in extracted text.";
	const fits = (s: string) =>
		s.length <= maxChars &&
		(!limits ||
			(Buffer.byteLength(s) <= limits.maxBytes &&
				s.split("\n").length <= limits.maxLines));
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
