import { mkdir } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { DEFAULTS } from "../config/index.ts";
import { readText, writeImmutable } from "./io.ts";
import { rememberNextPage } from "./number.ts";
import { PAGE_FILE, pad, pagePath } from "./path.ts";
import { userExcerpt } from "./text.ts";
import type {
	PageFileMeta,
	PagePlan,
	PagePrompts,
	PageTurn,
	PageWriteTarget,
	PreparedPageFile,
} from "./types.ts";

const UTF8 = new TextEncoder();
const FINGERPRINT_CHARS = 8;

/** 只预览路径；需要后续落盘时直接保留 preparePageFile 的结果。 */
export async function pagePathFor(
	page: PagePlan,
	target: PageWriteTarget,
): Promise<string> {
	return (await preparePageFile(page, target)).path;
}

/** 原件落盘：不覆盖同路径文件，内容冲突则拒绝提交。 */
export async function writePage(
	page: PagePlan,
	target: PageWriteTarget,
): Promise<string> {
	return writePreparedPage(await preparePageFile(page, target));
}

export async function writePreparedPage(
	file: PreparedPageFile,
): Promise<string> {
	await mkdir(dirname(file.path), { recursive: true });
	await writeImmutable(file.path, file.content);
	await rememberNextPage(file.target, file.number);
	return file.path;
}

export async function preparePageFile(
	page: PagePlan,
	target: PageWriteTarget,
): Promise<PreparedPageFile> {
	const prompt = target.prompt ?? DEFAULTS.prompt;
	const content = renderPage(page, prompt);
	const fingerprint = await fingerprintOf(content);
	return {
		target,
		number: page.number,
		path: pagePath(page, target, fingerprint),
		content,
	};
}

type MarkerEntry = { role: string; content: string; part?: number };

export function pageMarkers(
	entries: readonly MarkerEntry[],
	maxAnchorChars: number,
) {
	const anchors: string[] = [];
	const tools: string[] = [];
	for (const { role, content, part } of entries) {
		if (role === "user") {
			if ((part ?? 1) !== 1) continue;
			const anchor = userExcerpt(content, maxAnchorChars);
			if (anchor) anchors.push(anchor);
		} else if (role !== "assistant" && role !== "other") {
			tools.push(role);
		}
	}
	return { anchors, tools };
}

/** 从页文件读回页号、轮次范围、任务行、用户摘录与工具名；格式不符返回 undefined。 */
export async function readPageListEntry(
	path: string,
	taskLine: string = DEFAULTS.prompt.taskLine,
	maxAnchorChars: number = DEFAULTS.index.maxAnchorChars,
): Promise<PageFileMeta | undefined> {
	const matched = PAGE_FILE.exec(basename(path));
	if (matched === null) return undefined;
	const content = await readText(path);
	if (content === undefined) return undefined;
	const [, header, ...body] = content.split(/\r?\n/);
	const task = taskFromLine(header, taskLine);
	if (task === undefined) return undefined;
	const entries: MarkerEntry[] = [];
	for (const line of body) {
		const heading = /^## t\d+ {2}(\S+)(?: {2}part=(\d+))?(?: {2}.*)?$/.exec(
			line,
		);
		if (heading) {
			entries.push({
				role: heading[1] ?? "",
				part: Number(heading[2] ?? 1),
				content: "",
			});
			continue;
		}
		const last = entries.at(-1);
		if (last?.role === "user") last.content += `${line}\n`;
	}
	return {
		number: Number(matched[1]),
		from: Number(matched[2]),
		to: Number(matched[3]),
		task,
		...pageMarkers(entries, maxAnchorChars),
	};
}

export async function readTextFile(path: string): Promise<string | undefined> {
	return readText(path);
}

export function pageHeader(
	number: number,
	task: string,
	prompt: PagePrompts,
): string {
	const heading = prompt.pageHeading.replaceAll("{id}", `p${pad(number)}`);
	const taskLine = prompt.taskLine.replaceAll("{task}", () => task);
	return `${heading}\n${taskLine}\n\n`;
}

function renderPage(page: PagePlan, prompt: PagePrompts): string {
	const body = page.turns.map(renderTurn).join("\n\n");
	return `${pageHeader(page.number, page.task, prompt)}${body}\n`;
}

/** 每个条目一个 ## t<n> 标题；标题里没有的字段不写。 */
export function renderTurn(turn: PageTurn): string {
	const blocks: string[] = [];
	for (const entry of turn.entries) {
		const heading = [`## t${entry.index}`, entry.role];
		if (entry.part) heading.push(`part=${entry.part}`);
		if (entry.tool !== undefined && entry.tool !== "") heading.push(entry.tool);
		if (entry.exitCode !== undefined) heading.push(`exit=${entry.exitCode}`);
		const line = heading.join("  ");
		blocks.push(entry.content === "" ? line : `${line}\n${entry.content}`);
	}
	return blocks.join("\n\n");
}

function taskFromLine(
	line: string | undefined,
	template: string,
): string | undefined {
	if (line === undefined) return undefined;
	const [prefix, suffix] = template.split("{task}");
	if (prefix === undefined || suffix === undefined) return undefined;
	if (!line.startsWith(prefix) || !line.endsWith(suffix)) return undefined;
	return line.slice(prefix.length, line.length - suffix.length);
}

async function fingerprintOf(content: string): Promise<string> {
	const digest = await globalThis.crypto.subtle.digest(
		"SHA-256",
		UTF8.encode(content),
	);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0"),
	)
		.join("")
		.slice(0, FINGERPRINT_CHARS);
}
