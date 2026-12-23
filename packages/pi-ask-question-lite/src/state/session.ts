import type { Question } from "../schema/index.ts";
import type { Session } from "./types.ts";

/**
 * 会话里这几个数组与题号（或选项号）一一对齐：读不到就是会话自己坏了，就地抛错，
 * 不把 undefined 当正常值继续往下传。
 */
export function slot<T>(list: readonly T[], index: number): T {
	const item = list[index];
	if (item === undefined)
		throw new Error(`pi-ask: no session slot at index ${index}`);
	return item;
}

export function createSession(questions: Question[]): Session {
	return {
		questions,
		active: 0,
		focus: { kind: "option", index: 0 },
		selected: questions.map(() => []),
		customs: questions.map(() => ""),
		optionNotes: questions.map(() => ({})),
		noteDrafts: questions.map(() => ({})),
		customDrafts: questions.map(() => ""),
		collapsed: false,
		phase: { kind: "list" },
	};
}

// Single choice has one source of truth. Switching between an option, its
// annotation and a custom answer must never send the previous choice as well.
export function chooseOne(
	session: Session,
	index: number | undefined,
): Session {
	const i = session.active;
	const previous = slot(session.selected, i)[0];
	const keep = index !== undefined && previous === index;
	const drafts = { ...slot(session.noteDrafts, i) };
	if (!keep && previous !== undefined) delete drafts[previous];
	return {
		...session,
		selected: session.selected.with(i, index === undefined ? [] : [index]),
		optionNotes: keep ? session.optionNotes : session.optionNotes.with(i, {}),
		noteDrafts: session.noteDrafts.with(i, drafts),
		customs: session.customs.with(i, ""),
	};
}

export function isAnswered(session: Session, index: number): boolean {
	return (
		slot(session.selected, index).length > 0 ||
		slot(session.customs, index).trim() !== ""
	);
}
