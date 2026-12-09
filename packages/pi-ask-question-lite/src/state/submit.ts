import { isAnswered, slot } from "./session.ts";
import type { Answer, OptionNotes, Outcome, Session } from "./types.ts";

export function buildAnswers(session: Session): Answer[] {
	const answers: Answer[] = [];
	for (const [index, question] of session.questions.entries()) {
		if (!isAnswered(session, index)) continue;
		const selected = [...slot(session.selected, index)].sort((a, b) => a - b);
		const custom = slot(session.customs, index).trim();
		const stored = slot(session.optionNotes, index);
		const first = selected[0];
		const preview =
			first === undefined ? undefined : slot(question.options, first).preview;
		const notes = question.multiSelect
			? pickedNotes(stored, selected)
			: undefined;
		const only = selected.length === 1 ? first : undefined;
		const note =
			question.multiSelect || only === undefined
				? undefined
				: stored[String(only)];
		answers.push({
			index,
			question: question.question,
			selected,
			...(custom === "" ? {} : { custom }),
			...(note === undefined ? {} : { note }),
			...(notes === undefined ? {} : { notes }),
			...(preview === undefined ? {} : { preview }),
		});
	}
	return answers;
}

/** 多选只带选中的那几条：取消勾选时已经删过，这里再筛一遍防脏数据。 */
function pickedNotes(
	stored: OptionNotes,
	selected: readonly number[],
): OptionNotes | undefined {
	const notes: OptionNotes = {};
	for (const index of selected) {
		const note = stored[String(index)];
		if (note !== undefined) notes[String(index)] = note;
	}
	return Object.keys(notes).length === 0 ? undefined : notes;
}

/** 跳到下一道没结论的题；都答完了就提交。Confirm 跳过当前题时也算收尾。 */
export function advance(session: Session): Session {
	const count = session.questions.length;
	for (let step = 1; step < count; step += 1) {
		const candidate = (session.active + step) % count;
		if (isAnswered(session, candidate)) continue;
		return {
			...session,
			active: candidate,
			focus: { kind: "option", index: 0 },
			phase: { kind: "list" },
		};
	}
	return submit(session);
}

function submit(session: Session): Session {
	const answers = buildAnswers(session);
	if (answers.length === 0) return session;
	return done(session, {
		kind: "submit",
		answers,
		skipped: session.questions
			.map((_question, index) => index)
			.filter((index) => !isAnswered(session, index)),
	});
}

export function submitEarly(session: Session): Session {
	return submit(session);
}

export function done(session: Session, outcome: Outcome): Session {
	return { ...session, phase: { kind: "done", outcome } };
}
