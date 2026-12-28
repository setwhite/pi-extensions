import type { ResolvedConfig } from "../../config/index.ts";
import {
	fitJson,
	type Snapshot,
	type SnapshotElement,
} from "../../format/index.ts";
import { BridgeError } from "../../protocol/index.ts";
import { locator, type Step } from "./steps.ts";

type Output = ResolvedConfig["output"];
export type Observation = Extract<Step, { op: "read" | "text" | "changes" }>;
export function observation(step?: Step): step is Observation {
	return step?.op === "read" || step?.op === "text" || step?.op === "changes";
}
/** Body text next to the controls of an unfiltered read. */
const READ_TEXT_CHARS = 1800;
/** The same for a preview nobody asked for. */
export const PREVIEW_TEXT_CHARS = 800;
const MIN_TEXT_CHARS = 500;

export function snapshotArgs(
	step: Observation,
	output: Output,
	overview: number = READ_TEXT_CHARS,
) {
	const { maxElements, textChars } = output;
	if (step.op === "changes") return { mode: "changes", maxElements, textChars };
	return {
		mode: step.op === "read" ? "refs" : "text",
		...(step.op === "text" && { outline: true }),
		maxElements,
		textChars,
		query: step.value || undefined,
		...(overview &&
			step.op === "read" &&
			(step.value ? { rows: true, outline: true } : { rows: true, overview })),
		limit: Math.min(
			// Models often mean lines. A few characters would only cost a turn.
			Math.max(step.limit ?? textChars, MIN_TEXT_CHARS),
			textChars,
			step.op === "read" ? 3600 : 6000,
		),
		offset: step.op === "text" ? step.offset : undefined,
	};
}

export function clip(text: string, limit: number) {
	return text.length <= limit
		? text
		: `${text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}
const LABEL_CHARS = 120;
const OPTIONS_CHARS = 160;
const states = [
	"checked",
	"disabled",
	"selected",
	"expanded",
	"filled",
] as const;
function labelOf(el: SnapshotElement) {
	// An aria-label often repeats the visible text. Keep the longer one.
	const [name = "", text = ""] = [el.name, el.text].map((s) =>
		(s ?? "").replace(/\s+/g, " ").trim(),
	);
	if (name.includes(text)) return name;
	return text.includes(name) ? text : `${name} ${text}`;
}

const TRACKING =
	/^(spm\w*|utm_\w+|from|from_\w+|source|share_\w+|vd_source|seid|ref_src|si|trackid)$/i;
/** Without tracking parameters. Absolute, so it can be quoted as an answer. */
export function shortLink(href: string) {
	if (!URL.canParse(href)) return href;
	const link = new URL(href);
	const kept = link.search
		.slice(1)
		.split("&")
		.filter((pair) => pair && !TRACKING.test(pair.split("=", 1)[0] ?? ""));
	link.search = kept.join("&");
	return link.href;
}

function row(el: SnapshotElement, context?: string, links = false) {
	const role =
		el.type === "password" || el.type === "file" ? el.type : el.role || el.tag;
	return [
		`@${el.ref}`,
		role,
		clip(labelOf(el), LABEL_CHARS),
		el.choice !== undefined && `= ${el.choice}`,
		el.options && `[${clip(el.options, OPTIONS_CHARS)}]`,
		// A dropdown shows its choice, so "filled" adds nothing.
		...states.filter((k) => el[k] && !(k === "filled" && el.options)),
		el.frame,
		links && el.href && clip(shortLink(el.href), 180),
		context && `| ${clip(context.replace(/\s+/g, " "), LABEL_CHARS)}`,
	]
		.filter(Boolean)
		.join(" ");
}

const isNotice = (el: SnapshotElement) =>
	el.role === "status" || el.role === "alert";
const isLink = (el: SnapshotElement) => el.role === "link";
const isHeading = (el: SnapshotElement) => el.role === "heading";

/**
 * Drop lines that add nothing: icon links without a name, a heading that only
 * wraps its link, and a second link with the same name and address.
 */
function tidy(elements: SnapshotElement[]) {
	const seen = new Set<string>();
	return elements.filter((el, i) => {
		const label = labelOf(el);
		if (!label) return !(isLink(el) || (el.nav && el.role === "button"));
		if (
			isHeading(el) &&
			elements
				.slice(Math.max(0, i - 2), i + 3)
				.some((near) => isLink(near) && labelOf(near) === label)
		)
			return false;
		if (!isLink(el) || !el.href) return true;
		const key = `${label}\n${el.href}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

function controls(elements: SnapshotElement[], budget: number, links = false) {
	const lines: string[] = [];
	let remaining = budget;
	const counts = new Map<string, number>();
	const key = (el: SnapshotElement) => normalized(el.name || el.text);
	for (const el of elements)
		counts.set(key(el), (counts.get(key(el)) ?? 0) + 1);
	let group: string | undefined;
	for (const [i, item] of elements.entries()) {
		// Name a matched row once, above its controls. A lone control carries it.
		const shared =
			item.row && (item.row === group || item.row === elements[i + 1]?.row);
		const context =
			item.row ?? ((counts.get(key(item)) ?? 0) > 1 ? item.context : undefined);
		const line = row(item, shared ? undefined : context, links);
		const head = shared && item.row !== group ? `[${item.row}]` : undefined;
		const cost = line.length + 1 + (head ? head.length + 1 : 0);
		if (cost > remaining) {
			lines.push(`+${elements.length - i} more; narrow read`);
			return { lines, visible: elements.slice(0, i) };
		}
		if (head) lines.push(head);
		group = item.row;
		lines.push(line);
		remaining -= cost;
	}
	return { lines, visible: elements };
}

/** Site navigation by name only. A name is already a valid click target. */
function navigation(elements: SnapshotElement[], limit: number) {
	const names = [...new Set(elements.map(labelOf))];
	return names.length
		? [clip(`nav links (click by name): ${names.join(" · ")}`, limit)]
		: [];
}

/** 只补充本次动作新增或更新、且未被筛选结果覆盖的通知，不把已移除的旧通知当回执。 */
export function notices(change: Snapshot["changes"], shown?: Snapshot) {
	return change?.lines?.filter((line) => {
		const ref = /^[+~] (\S+) (?:status|alert) /.exec(line)?.[1];
		return ref && !shown?.elements?.some((el) => el.ref === ref);
	});
}

export function delta(change: Snapshot["changes"]) {
	if (!change) return "";
	return [
		change.note,
		...(change.lines ?? []).map((line) =>
			line.replace(/^([+~-]) (\S+) /, "$1 @$2 "),
		),
		!change.lines?.length && !change.note
			? `+${change.added} -${change.removed} ~${change.updated}`
			: "",
		change.text && `[new text]\n${change.text}`,
	]
		.filter(Boolean)
		.join("\n");
}

const isTitle = (line: string) => /^#+ /.test(line);
/** "### Name @12" names the same thing as the link "Name". */
const titleOf = (line: string) =>
	isTitle(line) ? line.replace(/^#+ /, "").replace(/ @\w+$/, "") : line;

// A preview has little room: results first, long link menus last.
function weight(el: SnapshotElement) {
	return isNotice(el) ? 0 : isLink(el) ? 2 : 1;
}

export function render(
	snapshot: Snapshot,
	output: Output,
	{
		preview = false,
		overview = false,
		step,
	}: { preview?: boolean; overview?: boolean; step?: Observation } = {},
) {
	if (!snapshot?.mode) throw new BridgeError("page_error", "missing snapshot");
	if (snapshot.changes) return delta(snapshot.changes);
	const filtered = step?.op === "read" && !!step.value;
	const elements = tidy(snapshot.elements ?? []);
	const menu = filtered ? [] : elements.filter((el) => el.nav && isLink(el));
	let body = snapshot.text || snapshot.summary;
	// The text below already lists these titles with their refs and their data.
	const titles = new Set(
		overview && body
			? body.split("\n").filter(isTitle).map(titleOf).map(normalized)
			: [],
	);
	// Results first: a saved notice below thirty controls goes unread.
	const shown = elements
		.filter(
			(el) =>
				!menu.includes(el) &&
				!((isLink(el) || isHeading(el)) && titles.has(normalized(labelOf(el)))),
		)
		.toSorted((a, b) => Number(isNotice(b)) - Number(isNotice(a)));
	const { lines, visible } = controls(
		preview ? shown.toSorted((a, b) => weight(a) - weight(b)) : shown,
		Math.min(output.refsChars, preview ? 1100 : 3600),
		filtered,
	);
	lines.push(...navigation(menu, preview ? 200 : 400));
	// Matching lines often repeat the controls and rows just listed.
	if (filtered && body) {
		const known = new Set(
			visible.flatMap((el) => {
				const label = labelOf(el);
				return (
					label.length <= LABEL_CHARS
						? [el.name, el.text, el.row, label]
						: [el.row]
				).map(normalized);
			}),
		);
		// 多条记录中，同名控件也可能是其余证据的唯一标识。不能只按前缀去重。
		const novel = (line: string) => !known.has(normalized(titleOf(line)));
		body = body.includes("\n\n")
			? body
					.split("\n\n")
					.filter((block) => block.split("\n").some(novel))
					.join("\n\n")
			: body.split("\n").filter(novel).join("\n");
	}
	if (body) {
		if (overview) lines.push("[text]");
		lines.push(body);
	}
	if (snapshot.nextOffset !== undefined)
		lines.push(
			`[next: ${JSON.stringify([
				"text",
				step?.value ?? "",
				snapshot.nextOffset,
				...(step?.op === "text" && step.limit ? [step.limit] : []),
			])}]`,
		);
	else if (snapshot.truncated)
		lines.push(
			// Repeated rows come with their own hint, which also yields the controls.
			overview && body && !snapshot.hints?.some((h) => h.includes(" in rows;"))
				? '[truncated; filter with ["text",["term1","term2"]]]'
				: "[truncated]",
		);
	lines.push(...(snapshot.hints ?? []));
	return lines.join("\n") || "(empty)";
}
export function json(value: unknown, limit: number) {
	const { text, truncated } = fitJson(value ?? null, Math.min(limit, 6000));
	return truncated ? `${text}\n[truncated]` : text;
}

type ReadControls = (query?: string, rows?: boolean) => Promise<Snapshot>;
function normalized(s?: string) {
	return (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
}

export function exactLabel(element: SnapshotElement, needle: string) {
	return (
		element.tag !== "output" &&
		(normalized(element.name) === needle || normalized(element.text) === needle)
	);
}

/** "Articles 28" or "Like (12)": the page appended a counter to the label. */
function countedLabel(element: SnapshotElement, needle: string) {
	const label = normalized(element.name || element.text);
	return (
		label.startsWith(needle) &&
		/^[\s(（·:]*\d[\d.,]*\s*[万亿km+]*[)）]?$/i.test(label.slice(needle.length))
	);
}

/** The start of a long label, such as a mail row without its date. */
function cutLabel(element: SnapshotElement, needle: string) {
	return (
		needle.length >= MIN_CUT_CHARS &&
		normalized(element.name || element.text).startsWith(needle)
	);
}
/** Short words like "Save" and "Pay later" must stay exact. */
const MIN_CUT_CHARS = 12;

/** One target can show up as a heading, its link and an image link. */
function distinct(hits: SnapshotElement[]) {
	const active = hits.filter((el) => !isHeading(el));
	const [first] = active;
	if (!first) return hits;
	return first.href && active.every((el) => el.href === first.href)
		? [first]
		: active;
}

/** "Edit | SO-9": a listed control named together with its row. */
async function listedControl(needle: string, read: ReadControls) {
	const cut = needle.lastIndexOf(" | ");
	if (cut < 1) return undefined;
	const name = needle.slice(0, cut);
	const place = needle.slice(cut + 3).replace(/…$/, "");
	const result = await read(name);
	if (result.hints?.some((h) => h.includes("more elements omitted")))
		return undefined;
	const hits = (result.elements ?? []).filter(
		(el) =>
			exactLabel(el, name) &&
			[el.row, el.context].some((text) => normalized(text).startsWith(place)),
	);
	return hits.length === 1 ? hits[0]?.ref : undefined;
}

// Never cache label matches across actions. Even the same page can replace
// controls or open a new tab. Only the companion may issue a usable ref.
export async function resolve(
	at: string | undefined,
	read: ReadControls,
	optional = false,
) {
	if (!at) return {};
	const target = locator(at);
	if (!("label" in target)) return target;
	const needle = normalized(target.label);
	const listed = await listedControl(needle, read);
	if (listed) return { ref: listed };
	const result = await read(needle);
	const elements = (result.elements ?? []).filter((el) => el.tag !== "output");
	// A substring like "Pay" in "Pay later" must not win a race with a late control.
	const exact = elements.filter((el) => exactLabel(el, needle));
	const hits = distinct(
		exact.length
			? exact
			: elements.filter(
					(el) => countedLabel(el, needle) || cutLabel(el, needle),
				),
	);
	const incomplete = result.hints?.some((h) =>
		h.includes("more elements omitted"),
	);
	const [only] = hits;
	if (!incomplete && hits.length === 1 && only?.ref) return { ref: only.ref };
	if (!incomplete && !hits.length && optional) return undefined;
	let candidates = hits.length ? hits : elements;
	// The caller may have named the row instead of the control in it.
	if (!candidates.length)
		candidates = (await read(needle, true)).elements ?? [];
	// Site navigation comes first in the page but is rarely what was meant.
	if (!candidates.length)
		candidates = tidy((await read()).elements ?? []).toSorted(
			(a, b) => Number(!!a.nav) - Number(!!b.nav) || weight(a) - weight(b),
		);
	const reason = incomplete
		? "incomplete"
		: hits.length
			? "ambiguous"
			: "not found";
	throw new BridgeError(
		"page_error",
		[
			`${reason}: ${clip(at, 100)}; use @ref`,
			...controls(candidates.slice(0, 6), 600).lines,
			...(result.hints?.filter((h) => h.includes("behind the open dialog")) ??
				[]),
		].join("\n"),
	);
}
