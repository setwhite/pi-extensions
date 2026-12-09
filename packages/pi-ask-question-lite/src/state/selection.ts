import { copyNotes } from "./notes.ts";
import { slot } from "./session.ts";
import { advance } from "./submit.ts";
import type { Session } from "./types.ts";

export function confirm(session: Session): Session {
	if (session.focus.kind === "custom") {
		const initial =
			slot(session.customs, session.active) ||
			slot(session.customDrafts, session.active);
		return { ...session, phase: { kind: "custom", initial } };
	}
	if (session.focus.kind === "confirm") return advance(session);
	// 多选的 Enter 就是勾选，收题走 Confirm 行，避免一按 Enter 跳过本题。
	if (slot(session.questions, session.active).multiSelect)
		return toggleOption(session, session.focus.index);
	return advance(select(session, session.focus.index));
}

export function pickDigit(session: Session, value: number): Session {
	const question = slot(session.questions, session.active);
	const index = value - 1;
	if (index < 0 || index >= question.options.length) return session;
	if (question.multiSelect) return toggleOption(session, index);
	return advance(select(session, index));
}

function select(session: Session, index: number): Session {
	const selected = session.selected.map((entry) => [...entry]);
	const previous = slot(selected, session.active)[0];
	selected[session.active] = [index];
	const optionNotes = copyNotes(session.optionNotes);
	if (previous !== undefined && previous !== index)
		delete slot(optionNotes, session.active)[String(previous)];
	return { ...session, selected, optionNotes };
}

function toggleOption(session: Session, index: number): Session {
	const selected = session.selected.map((entry) => [...entry]);
	const current = slot(selected, session.active);
	const checked = current.includes(index);
	selected[session.active] = checked
		? current.filter((entry) => entry !== index)
		: [...current, index].sort((a, b) => a - b);
	const optionNotes = copyNotes(session.optionNotes);
	const noteDrafts = copyNotes(session.noteDrafts);
	if (checked) {
		// 取消勾选就把它那条 note 连同草稿一起丢掉，别留着下次按 e 又冒出来。
		delete slot(optionNotes, session.active)[String(index)];
		delete slot(noteDrafts, session.active)[String(index)];
	}
	return { ...session, selected, optionNotes, noteDrafts };
}
