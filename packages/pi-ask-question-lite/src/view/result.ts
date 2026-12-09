import type { Answer, AskDetails } from "../state/index.ts";
import {
	type DisplayQuestion,
	displayTitle,
	noteFor,
	oneLine,
	questionLabel,
	withNote,
} from "./display.ts";

export function callLabels(questions: readonly DisplayQuestion[]): string {
	return questions.map(displayTitle).join(" · ");
}

export type ResultLine = {
	text: string;
	kind: "answer" | "skipped" | "aborted";
};

/** 结果摘要：每题一行，跳过的题 dim，中止只有一行。 */
export function resultLines(
	details: AskDetails,
	questions: readonly DisplayQuestion[],
): ResultLine[] {
	if (details.aborted) return [{ text: "✗ aborted", kind: "aborted" }];

	const lines: ResultLine[] = [];
	for (const entry of resultEntries(details, questions)) {
		if (entry.answer === undefined) {
			if (entry.skipped)
				lines.push({
					text: `${questionLabel(entry.question, entry.index)}: skipped`,
					kind: "skipped",
				});
			continue;
		}
		lines.push({
			text: `✓ ${questionLabel(entry.question, entry.index)}: ${answerText(entry.answer, entry.question)}`,
			kind: "answer",
		});
	}
	return lines;
}

type ResultEntry = {
	index: number;
	question: DisplayQuestion | undefined;
	answer: Answer | undefined;
	skipped: boolean;
};

/** 结果行的公共骨架：按题序把答题、跳过、没提到的题都排出来。 */
function resultEntries(
	details: AskDetails,
	questions: readonly DisplayQuestion[],
): ResultEntry[] {
	const answers = new Map(
		details.answers.map((answer) => [answer.index, answer]),
	);
	const skipped = new Set(details.skipped ?? []);
	const count = Math.max(
		questions.length,
		...details.answers.map((answer) => answer.index + 1),
		...[...skipped].map((index) => index + 1),
	);
	const entries: ResultEntry[] = [];
	for (let index = 0; index < count; index += 1)
		entries.push({
			index,
			question: questions[index],
			answer: answers.get(index),
			skipped: skipped.has(index),
		});
	return entries;
}

/**
 * 展开态（宿主 Ctrl+O）：每题给出完整题干、选中的选项与各自的 note、custom，
 * 跳过的题也带上题干，不再压成一行短标签。
 */
export function expandedLines(
	details: AskDetails,
	questions: readonly DisplayQuestion[],
): ResultLine[] {
	if (details.aborted) return [{ text: "✗ aborted", kind: "aborted" }];

	const lines: ResultLine[] = [];
	for (const entry of resultEntries(details, questions)) {
		const label = questionLabel(entry.question, entry.index);
		const body = questionLines(entry.question, label);
		if (entry.answer === undefined) {
			if (entry.skipped)
				lines.push({
					text: block(`${label}: skipped`, body),
					kind: "skipped",
				});
			continue;
		}
		lines.push({
			text: block(`✓ ${label}`, [
				...body,
				...answerLines(entry.answer, entry.question),
			]),
			kind: "answer",
		});
	}
	return lines;
}

function block(header: string, body: readonly string[]): string {
	return [header, ...body.map((line) => `  ${line}`)].join("\n");
}

/** 完整题干；没有 tabLabel 且只有一行时它已经写在标题里了，不再重复。 */
function questionLines(
	question: DisplayQuestion | undefined,
	label: string,
): string[] {
	if (question === undefined) return [];
	const lines = question.question.split(/\r?\n/).map((line) => line.trimEnd());
	while (lines.length > 0 && lines.at(-1) === "") lines.pop();
	return lines.length === 1 && lines[0] === label ? [] : lines;
}

function answerLines(
	answer: Answer,
	question: DisplayQuestion | undefined,
): string[] {
	const lines = answer.selected.map((index) => {
		const label = question?.options[index]?.label;
		return `- ${withNote(
			label === undefined ? `#${index + 1}` : oneLine(label),
			noteFor(answer, index),
		)}`;
	});
	if (answer.custom !== undefined) lines.push(`custom: ${answer.custom}`);
	return lines;
}

function answerText(
	answer: Answer,
	question: DisplayQuestion | undefined,
): string {
	const parts = answer.selected.map((index) => {
		const label = question?.options[index]?.label;
		return withNote(
			label === undefined ? `#${index + 1}` : oneLine(label),
			noteFor(answer, index),
		);
	});
	if (answer.custom !== undefined) parts.push(`custom: ${answer.custom}`);
	return parts.join(" · ");
}
