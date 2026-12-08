import type { SummaryRecord, TranscriptMessage } from "./contract.ts";
import { pathsIn } from "./paths.ts";

/** 一行以 `$ ` 开头的命令。 */
const COMMAND = /^\$\s+(.+)$/gm;
/** `exit 1` 与 `exit code 1` 都算退出码。 */
const EXIT_CODE = /\bexit (?:code )?(\d+)\b/gi;

const PREVIEW = 80;
const COMMAND_LIMIT = 6;
const EXIT_LIMIT = 3;
const FACT_LIMIT = 20;

export interface ProgrammaticInput {
	notice: string;
	messages: readonly TranscriptMessage[];
}

/** 按码点截断：slice 会把 emoji 切成孤立代理，写盘时变成一个 U+FFFD。 */
function clip(value: string): string {
	const points = Array.from(value);
	return points.length > PREVIEW ? points.slice(0, PREVIEW).join("") : value;
}

function bodyLines(text: string): string[] {
	return text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");
}

function extract(
	text: string,
	pattern: RegExp,
	pick: (match: RegExpMatchArray) => string,
): string[] {
	return [...text.matchAll(pattern)].map(pick).filter((value) => value !== "");
}

/** 首条消息的首行与末条消息的末行：按这一页自己的内容算，不跨页拼接。 */
function previews(messages: readonly TranscriptMessage[]): {
	head?: string;
	tail?: string;
} {
	const head = bodyLines(messages[0]?.text ?? "")[0];
	const tail = bodyLines(messages.at(-1)?.text ?? "").at(-1);
	return { head, tail };
}

/**
 * 纯程序抽取：命令、退出码、路径与头尾预览，零模型请求。
 * 每类各自去重再截断，事实总量有上限，不随工具输出长度膨胀。
 */
export function programmaticSummary(input: ProgrammaticInput): SummaryRecord {
	const text = input.messages.map((message) => message.text).join("\n");
	const commands = [
		...new Set(extract(text, COMMAND, (match) => (match[1] ?? "").trim())),
	].slice(0, COMMAND_LIMIT);
	const exits = [
		...new Set(extract(text, EXIT_CODE, (match) => match[1] ?? "")),
	].slice(0, EXIT_LIMIT);
	const { head, tail } = previews(input.messages);
	const facts = [
		...commands.map((command) => `command: ${command}`),
		...exits.map((code) => `exit code: ${code}`),
		...pathsIn(text).map((file) => `file: ${file}`),
		...(head === undefined ? [] : [`head: ${clip(head)}`]),
		...(tail === undefined || tail === head ? [] : [`tail: ${clip(tail)}`]),
	];
	return {
		notice: input.notice,
		facts: facts.slice(0, FACT_LIMIT),
		open: [],
		done: [],
	};
}
