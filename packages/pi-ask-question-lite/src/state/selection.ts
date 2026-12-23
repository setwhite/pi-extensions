import { chooseOne, slot } from "./session.ts";
import { advance } from "./submit.ts";
import type { Session } from "./types.ts";

export function confirm(session: Session): Session {
	if (session.focus.kind === "custom") {
		const initial = slot(session.customDrafts, session.active);
		return { ...session, phase: { kind: "custom", initial } };
	}
	if (session.focus.kind === "confirm") return advance(session);
	return pickDigit(session, session.focus.index + 1);
}

export function pickDigit(session: Session, value: number): Session {
	const question = slot(session.questions, session.active);
	const index = value - 1;
	if (index < 0 || index >= question.options.length) return session;
	if (!question.multiSelect) return advance(chooseOne(session, index));
	const current = slot(session.selected, session.active);
	const checked = current.includes(index);
	const options = checked
		? current.filter((entry) => entry !== index)
		: [...current, index].sort((a, b) => a - b);
	const selected = session.selected.with(session.active, options);
	if (!checked) return { ...session, selected };
	const remove = (items: Session["optionNotes"]) => {
		const notes = { ...slot(items, session.active) };
		delete notes[index];
		return items.with(session.active, notes);
	};
	return {
		...session,
		selected,
		optionNotes: remove(session.optionNotes),
		noteDrafts: remove(session.noteDrafts),
	};
}
