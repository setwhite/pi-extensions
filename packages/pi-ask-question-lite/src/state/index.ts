import { move, switchQuestion } from "./navigation.ts";
import {
	annotate,
	cancelCustom,
	cancelNote,
	commitCustom,
	commitNote,
} from "./notes.ts";
import { confirm, pickDigit } from "./selection.ts";
import { done, submitEarly } from "./submit.ts";
import type { Action, Session } from "./types.ts";

export function reduce(session: Session, action: Action): Session {
	if (session.phase.kind === "done") return session;

	// 折叠时只看得到那一行，别的键一律不生效，免得盲操作改掉答案。
	if (session.collapsed) {
		if (action.kind === "toggleCollapse")
			return { ...session, collapsed: false };
		if (action.kind === "escape") return done(session, { kind: "abort" });
		return session;
	}

	switch (action.kind) {
		case "toggleCollapse":
			return session.phase.kind === "list"
				? { ...session, collapsed: true }
				: session;
		case "commitNote":
			return commitNote(session, action.text);
		case "cancelNote":
			return cancelNote(session, action.text);
		case "commitCustom":
			return commitCustom(session, action.text);
		case "cancelCustom":
			return cancelCustom(session, action.text);
		case "escape":
			if (session.phase.kind !== "list") return session;
			return done(session, { kind: "abort" });
		default:
			break;
	}

	if (session.phase.kind !== "list") return session;

	switch (action.kind) {
		case "up":
			return move(session, -1);
		case "down":
			return move(session, 1);
		case "nextQuestion":
			return switchQuestion(session, 1);
		case "prevQuestion":
			return switchQuestion(session, -1);
		case "confirm":
			return confirm(session);
		case "digit":
			return pickDigit(session, action.value);
		case "annotate":
			return annotate(session);
		case "submitEarly":
			return submitEarly(session);
		default:
			return session;
	}
}

export { createSession, isAnswered } from "./session.ts";
export { buildAnswers } from "./submit.ts";
export type {
	Action,
	Answer,
	AskDetails,
	Focus,
	OptionNotes,
	Outcome,
	Phase,
	Session,
} from "./types.ts";
