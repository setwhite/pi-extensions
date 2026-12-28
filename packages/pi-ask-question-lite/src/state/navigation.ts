import { isAnswered, slot } from "./session.ts";
import type { Focus, Session } from "./types.ts";

export function move(session: Session, delta: number): Session {
	const count = rowCount(session);
	const next = Math.min(count - 1, Math.max(0, focusRow(session) + delta));
	return { ...session, focus: focusAt(session, next) };
}

/** 行数 = 选项 + Custom（+ 多选题的 Confirm）。 */
export function rowCount(session: Session): number {
	const question = slot(session.questions, session.active);
	return question.options.length + (question.multiSelect ? 2 : 1);
}

export function focusRow(session: Session): number {
	const options = slot(session.questions, session.active).options.length;
	if (session.focus.kind === "option") return session.focus.index;
	return session.focus.kind === "custom" ? options : options + 1;
}

export function focusAt(session: Session, row: number): Focus {
	const options = slot(session.questions, session.active).options.length;
	if (row < options) return { kind: "option", index: row };
	return row === options ? { kind: "custom" } : { kind: "confirm" };
}

export function switchQuestion(session: Session, delta: number): Session {
	const count = session.questions.length;
	if (count < 2) return session;
	const active = (session.active + delta + count) % count;
	return { ...session, active, focus: answerFocus(session, active) };
}

/** 回看已答的题时停在答案上，按 Enter 保持原答案。多选停在确认行，否则 Enter 会取消勾选。 */
function answerFocus(session: Session, active: number): Focus {
	if (!isAnswered(session, active)) return { kind: "option", index: 0 };
	if (slot(session.questions, active).multiSelect) return { kind: "confirm" };
	const index = slot(session.selected, active)[0];
	return index === undefined ? { kind: "custom" } : { kind: "option", index };
}
