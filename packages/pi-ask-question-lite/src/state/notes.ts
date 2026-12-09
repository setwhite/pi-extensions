import { slot } from "./session.ts";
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
		phase: { kind: "note", option, initial: settled || draft },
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
	const selected = session.selected.map((entry) => [...entry]);
	selected[session.active] = question.multiSelect
		? [...new Set([...slot(selected, session.active), option])].sort(
				(a, b) => a - b,
			)
		: [option];
	const optionNotes = copyNotes(session.optionNotes);
	const noteDrafts = copyNotes(session.noteDrafts);
	// 单选只可能有选中项那一条，其他选项的旧 note 顺带清掉。
	if (!question.multiSelect) optionNotes[session.active] = {};
	setNote(slot(optionNotes, session.active), String(option), note);
	setNote(slot(noteDrafts, session.active), String(option), note);
	const next: Session = {
		...session,
		selected,
		optionNotes,
		noteDrafts,
		focus: { kind: "option", index: option },
		phase: { kind: "list" },
	};
	return question.multiSelect ? next : advance(next);
}

export function cancelNote(session: Session, text: string): Session {
	if (session.phase.kind !== "note") return session;
	const noteDrafts = copyNotes(session.noteDrafts);
	setNote(slot(noteDrafts, session.active), String(session.phase.option), text);
	return {
		...session,
		noteDrafts,
		focus: { kind: "option", index: session.phase.option },
		phase: { kind: "list" },
	};
}

export function copyNotes(notes: OptionNotes[]): OptionNotes[] {
	return notes.map((entry) => ({ ...entry }));
}

/** 空白就是清掉这条，别留空串让界面渲染出一个空的补充行。 */
function setNote(entry: OptionNotes, key: string, text: string): void {
	if (text.trim() === "") delete entry[key];
	else entry[key] = text.trim();
}

export function commitCustom(session: Session, text: string): Session {
	if (session.phase.kind !== "custom") return session;
	const custom = text.trim();
	const customs = [...session.customs];
	customs[session.active] = custom;
	const customDrafts = [...session.customDrafts];
	customDrafts[session.active] = custom;
	const next: Session = {
		...session,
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
