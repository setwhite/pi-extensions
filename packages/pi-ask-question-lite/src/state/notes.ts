import { chooseOne, slot } from "./session.ts";
import { advance } from "./submit.ts";
import type { OptionNotes, Session } from "./types.ts";

export function annotate(session: Session): Session {
	if (session.focus.kind !== "option") return session;
	const option = session.focus.index;
	const key = String(option);
	const settled = slot(session.optionNotes, session.active)[key] ?? "";
	const draft = slot(session.noteDrafts, session.active)[key] ?? "";
	return {
		...session,
		phase: { kind: "note", option, initial: draft || settled },
	};
}

/**
 * note 落在选项上：单选一题只留一条、落地就推进；多选每条跟着自己的选项，
 * 落地只保证该选项勾上，焦点留在列表继续操作。
 */
export function commitNote(session: Session, text: string): Session {
	if (session.phase.kind !== "note") return session;
	const question = slot(session.questions, session.active);
	const option = session.phase.option;
	const note = text.trim();
	const base = question.multiSelect ? session : chooseOne(session, option);
	const selected = slot(base.selected, session.active);
	const next: Session = {
		...base,
		selected: selected.includes(option)
			? base.selected
			: base.selected.with(
					session.active,
					[...selected, option].sort((a, b) => a - b),
				),
		optionNotes: updateNote(base.optionNotes, session.active, option, note),
		noteDrafts: updateNote(base.noteDrafts, session.active, option, note),
		focus: { kind: "option", index: option },
		phase: { kind: "list" },
	};
	return question.multiSelect ? next : advance(next);
}

export function cancelNote(session: Session, text: string): Session {
	if (session.phase.kind !== "note") return session;
	return {
		...session,
		noteDrafts: updateNote(
			session.noteDrafts,
			session.active,
			session.phase.option,
			text,
		),
		focus: { kind: "option", index: session.phase.option },
		phase: { kind: "list" },
	};
}

function updateNote(
	notes: OptionNotes[],
	active: number,
	option: number,
	text: string,
): OptionNotes[] {
	const current = { ...slot(notes, active) };
	if (text.trim()) current[option] = text.trim();
	else delete current[option];
	return notes.with(active, current);
}

export function commitCustom(session: Session, text: string): Session {
	if (session.phase.kind !== "custom") return session;
	const custom = text.trim();
	const customs = [...session.customs];
	customs[session.active] = custom;
	const customDrafts = [...session.customDrafts];
	customDrafts[session.active] = custom;
	const next: Session = {
		...(custom && !slot(session.questions, session.active).multiSelect
			? chooseOne(session, undefined)
			: session),
		customs,
		customDrafts,
		focus: { kind: "custom" },
		phase: { kind: "list" },
	};
	return custom === "" ? next : advance(next);
}

export function cancelCustom(session: Session, text: string): Session {
	if (session.phase.kind !== "custom") return session;
	const customDrafts = [...session.customDrafts];
	customDrafts[session.active] = text;
	return { ...session, customDrafts, phase: { kind: "list" } };
}
