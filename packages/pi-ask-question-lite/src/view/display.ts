import type { Answer } from "../state/index.ts";

/** 调用行的题目标签：`tabLabel`，缺省取 question 首行。 */
export type DisplayQuestion = {
	tabLabel?: string;
	question: string;
	options: { label: string }[];
};

/** render() 返回的每个元素必须正好一行：任何换行只取首行。 */
export function oneLine(text: string): string {
	return (text.split(/\r?\n/)[0] ?? "").trim();
}

export function questionLabel(
	question: DisplayQuestion | undefined,
	index: number,
): string {
	return question === undefined
		? `Q${index + 1}`
		: displayTitle(question, index);
}

/** 补充说明紧跟它说明的那个选项；单选只有一条，多选按选项下标取。 */
export function noteFor(answer: Answer, index: number): string | undefined {
	return answer.notes?.[String(index)] ?? answer.note;
}

export function withNote(label: string, note: string | undefined): string {
	return note === undefined ? label : `${label} (note: ${note})`;
}

export function displayTitle(question: DisplayQuestion, index: number): string {
	const tabLabel = oneLine(question.tabLabel ?? "");
	if (tabLabel !== "") return tabLabel;
	const text = oneLine(question.question);
	return text === "" ? `Q${index + 1}` : text;
}
