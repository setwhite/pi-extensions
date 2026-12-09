import { mkdir } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { DEFAULTS } from "../config/index.ts";
import { readText, writeImmutable } from "./io.ts";
import { rememberNextPage } from "./number.ts";
import { PAGE_FILE, pad, pagePath } from "./path.ts";
import type {
	PageFileMeta,
	PageMeta,
	PagePlan,
	PagePrompts,
	PageTurn,
	PageWriteTarget,
	PreparedPageFile,
} from "./types.ts";

const UTF8 = new TextEncoder();
const FINGERPRINT_CHARS = 8;

/** 预热用的路径预览：不落盘，路径与 writePage 完全一致。 */
export async function pagePathFor(
	page: PagePlan,
	target: PageWriteTarget,
): Promise<string> {
	return (await preparePageFile(page, target)).path;
}

/** 原件落盘：同路径二次写入直接跳过，绝不覆盖。返回页文件的绝对路径。 */
export async function writePage(
	page: PagePlan,
	target: PageWriteTarget,
): Promise<string> {
	const prepared = await preparePageFile(page, target);
	await mkdir(dirname(prepared.path), { recursive: true });
	await writeImmutable(prepared.path, prepared.content);
	await rememberNextPage(target, page.number);
	return prepared.path;
}

async function preparePageFile(
	page: PagePlan,
	target: PageWriteTarget,
): Promise<PreparedPageFile> {
	const prompt = target.prompt ?? DEFAULTS.prompt;
	const content = renderPage(page, prompt);
	const fingerprint = await fingerprintOf(content);
	return { path: pagePath(page, target, fingerprint), content };
}

/** 从页文件读回页号、轮次范围与任务行；缺失或不是标准页文件时返回 undefined。 */
export async function readPageMeta(
	path: string,
	taskLine: string = DEFAULTS.prompt.taskLine,
): Promise<PageMeta | undefined> {
	const name = basename(path);
	const matched = PAGE_FILE.exec(name);
	if (matched === null) return undefined;
	const content = await readText(path);
	if (content === undefined) return undefined;
	const task = taskFromLine(content.split(/\r?\n/, 2)[1], taskLine);
	if (task === undefined) return undefined;
	return {
		number: Number(matched[1]),
		from: Number(matched[2]),
		to: Number(matched[3]),
		task,
	};
}

/** 从页文件读回页号、轮次范围、任务行、user 首句与工具名；格式不符返回 undefined。 */
export async function readPageListEntry(
	path: string,
	taskLine: string = DEFAULTS.prompt.taskLine,
): Promise<PageFileMeta | undefined> {
	const meta = await readPageMeta(path, taskLine);
	const content = await readText(path);
	if (meta === undefined || content === undefined) return undefined;
	const anchors: string[] = [];
	const tools: string[] = [];
	let userContent = false;
	for (const line of content.split(/\r?\n/).slice(2)) {
		const heading = /^## t\d+ {2}(\S+)(?: {2}(.*))?$/.exec(line);
		if (heading !== null) {
			const role = heading[1] ?? "";
			userContent = role === "user";
			if (role !== "user" && role !== "assistant") tools.push(role);
			continue;
		}
		if (!userContent || line.trim() === "") continue;
		anchors.push(line.trim());
		userContent = false;
	}
	return { ...meta, anchors, tools };
}

export async function readTextFile(path: string): Promise<string | undefined> {
	return readText(path);
}

function renderPage(page: PagePlan, prompt: PagePrompts): string {
	const heading = prompt.pageHeading.replaceAll("{id}", `p${pad(page.number)}`);
	const task = prompt.taskLine.replaceAll("{task}", page.task);
	const body = page.turns.map(renderTurn).join("\n\n");
	return `${heading}\n${task}\n\n${body}\n`;
}

/** 每个条目一个 ## t<n> 标题；标题里没有的字段不写。 */
export function renderTurn(turn: PageTurn): string {
	const blocks: string[] = [];
	for (const entry of turn.entries) {
		const heading = [`## t${entry.index}`, entry.role];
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
