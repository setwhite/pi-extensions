import type { Question } from "../schema/index.ts";
import type { Outcome } from "../state/index.ts";
import { noteFor, withNote } from "./display.ts";

export function summarize(outcome: Outcome, questions: Question[]): string {
	if (outcome.kind === "abort") {
		return "User aborted the questions without answering. Do not repeat them unless the user asks.";
	}
	const lines = outcome.answers.map((answer) => {
		const labels = answer.selected
			.map((index) =>
				withNote(
					questions[answer.index]?.options[index]?.label ?? `#${index + 1}`,
					noteFor(answer, index),
				),
			)
			.join(", ");
		const parts: string[] = [];
		if (labels !== "") parts.push(labels);
		if (answer.custom !== undefined) parts.push(`custom: ${answer.custom}`);
		return `${answer.index + 1}. ${answer.question} => ${parts.join(" | ")}`;
	});
	const skipped =
		outcome.skipped.length > 0
			? ` Skipped questions: ${outcome.skipped.map((index) => index + 1).join(", ")}.`
			: "";
	return `Answered ${outcome.answers.length} of ${questions.length} questions.\n${lines.join("\n")}${skipped}`;
}
