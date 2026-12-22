import type { ResolvedConfig } from "../../config/index.ts";
import {
	fitJson,
	type Snapshot,
	type SnapshotElement,
} from "../../format/index.ts";
import { BridgeError } from "../../protocol/index.ts";
import { locator, type Step } from "./steps.ts";

type Output = ResolvedConfig["output"];
type Observation = Extract<Step, { op: "read" | "text" | "changes" }>;
export function observation(step?: Step): step is Observation {
	return step?.op === "read" || step?.op === "text" || step?.op === "changes";
}
export function snapshotArgs(step: Observation, output: Output) {
	const { maxElements, textChars } = output;
	if (step.op === "changes") return { mode: "changes", maxElements, textChars };
	return {
		mode: step.op === "read" ? "refs" : "text",
		maxElements,
		textChars,
		query: step.value || undefined,
		limit: Math.min(
			step.limit ?? textChars,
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
const states = [
	"checked",
	"disabled",
	"selected",
	"expanded",
	"filled",
] as const;
function row(el: SnapshotElement) {
	const role =
		el.type === "password" || el.type === "file" ? el.type : el.role || el.tag;
	const label = [...new Set([el.name, el.text].filter(Boolean))]
		.join(" ")
		.replace(/\s+/g, " ");
	return [
		`@${el.ref}`,
		role,
		clip(label, 120),
		...states.filter((k) => el[k]),
		el.frame,
		el.href && clip(el.href, 180),
	]
		.filter(Boolean)
		.join(" ");
}
function controls(elements: SnapshotElement[], budget: number) {
	const lines: string[] = [];
	let remaining = budget;
	for (const item of elements) {
		const line = row(item);
		if (line.length + 1 > remaining) {
			lines.push(`+${elements.length - lines.length} more; narrow read`);
			break;
		}
		lines.push(line);
		remaining -= line.length + 1;
	}
	return lines;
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
	]
		.filter(Boolean)
		.join("\n");
}

export function render(snapshot: Snapshot, output: Output) {
	if (!snapshot?.mode) throw new BridgeError("page_error", "missing snapshot");
	if (snapshot.changes) return delta(snapshot.changes);
	const lines = controls(
		snapshot.elements ?? [],
		Math.min(output.refsChars, 3600),
	);
	const body = snapshot.text || snapshot.summary;
	if (body) lines.push(body);
	if (snapshot.nextOffset !== undefined)
		lines.push(`[next offset=${snapshot.nextOffset}]`);
	else if (snapshot.truncated) lines.push("[truncated]");
	lines.push(...(snapshot.hints ?? []));
	return lines.join("\n") || "(empty)";
}
export function json(value: unknown, limit: number) {
	const { text, truncated } = fitJson(value ?? null, Math.min(limit, 6000));
	return truncated ? `${text}\n[truncated]` : text;
}

type ReadControls = (query?: string) => Promise<Snapshot>;
function normalized(s?: string) {
	return (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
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
	const result = await read(needle);
	const elements = result.elements ?? [];
	const tiers = [
		(el: SnapshotElement) => normalized(el.name) === needle,
		(el: SnapshotElement) => normalized(el.text) === needle,
		(el: SnapshotElement) =>
			normalized(el.name).includes(needle) ||
			normalized(el.text).includes(needle),
	];
	const hits =
		tiers
			.map((matches) => elements.filter(matches))
			.find((tier) => tier.length) ?? [];
	const incomplete = result.hints?.some((h) =>
		h.includes("more elements omitted"),
	);
	const [only] = hits;
	if (!incomplete && hits.length === 1 && only?.ref) return { ref: only.ref };
	if (!incomplete && !hits.length && optional) return undefined;
	const candidates = hits.length
		? hits
		: elements.length
			? elements
			: ((await read()).elements ?? []);
	const reason = incomplete
		? "incomplete"
		: hits.length
			? "ambiguous"
			: "not found";
	throw new BridgeError(
		"page_error",
		[
			`${reason}: ${clip(at, 100)}; use @ref`,
			...controls(candidates.slice(0, 6), 600),
		].join("\n"),
	);
}
