import type { SummaryRecord, TranscriptMessage } from "./contract.ts";
import { renderReference } from "./prompt.ts";

/** 一行以 `$ ` 开头的命令。 */
const COMMAND = /^\$\s+(.+)$/gm;
/** `exit 1` 与 `exit code 1` 都算退出码。 */
const EXIT_CODE = /\bexit (?:code )?(\d+)\b/gi;
/** 带扩展名的路径，用来给原件里的文件定位。 */
const FILE_PATH = /[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.[a-z]{1,5}\b/g;

const PREVIEW = 80;

export interface ProgrammaticInput {
	notice: string;
	referenceTemplate: string;
	coldPagePath: string;
	messages: readonly TranscriptMessage[];
	/** 没有命令也没有正文时的兜底主题，如 `tool output`。 */
	label: string;
}

function unique(items: readonly string[]): string[] {
	return [...new Set(items)];
}

function extract(
	text: string,
	pattern: RegExp,
	pick: (match: RegExpMatchArray) => string,
): string[] {
	return unique(
		[...text.matchAll(pattern)].map(pick).filter((value) => value !== ""),
	);
}

function clip(value: string): string {
	return value.length > PREVIEW ? value.slice(0, PREVIEW) : value;
}

function bodyLines(text: string): string[] {
	return text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line !== "");
}

/**
 * 纯程序抽取：命令、退出码、路径与头尾预览，零模型请求。
 * 路径指针同样由程序拼，{topic} 取第一条命令或首行。
 */
export function programmaticSummary(input: ProgrammaticInput): SummaryRecord {
	const text = input.messages.map((message) => message.text).join("\n");
	const lines = bodyLines(text);
	const commands = extract(text, COMMAND, (match) => (match[1] ?? "").trim());
	const exits = extract(text, EXIT_CODE, (match) => match[1] ?? "");
	const files = extract(text, FILE_PATH, (match) => match[0]);
	const head = lines[0];
	const tail = lines.at(-1);
	const facts = [
		...commands.map((command) => `command: ${command}`),
		...exits.map((code) => `exit code: ${code}`),
		...files.map((file) => `file: ${file}`),
		...(head === undefined ? [] : [`head: ${clip(head)}`]),
		...(tail === undefined || tail === head ? [] : [`tail: ${clip(tail)}`]),
	];
	return {
		notice: input.notice,
		facts,
		open: [],
		done: [],
		pointers: [
			renderReference(
				input.referenceTemplate,
				clip(commands[0] ?? head ?? input.label),
				input.coldPagePath,
			),
		],
	};
}
