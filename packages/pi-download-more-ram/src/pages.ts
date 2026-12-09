import {
	link,
	mkdir,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { DEFAULTS } from "./config.ts";

/** CJK 字符与全角标点：一个字符约一个 token。 */
const CJK =
	/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff01-\uff60]/g;
const UTF8 = new TextEncoder();
const TASK_CHARS = 60;
const FINGERPRINT_CHARS = 8;
const SEGMENT_CHARS = 8;
const SAFE_SEGMENT = /[^A-Za-z0-9._-]/g;
const PAGE_FILE = /^p(\d+)-t(\d+)-(\d+)-[0-9a-f]{8}\.md$/;
const NEXT_PAGE_FILE = ".next-page";

/** 一条进页的会话条目；index 是分支里的条目序号，从 1 起。 */
export type PageEntry = {
	readonly index: number;
	/** 标题第一个字段：user、assistant 或工具名。 */
	readonly role: string;
	/** 标题第二个字段：工具调用摘要，例如 bash 的 command。 */
	readonly tool?: string;
	readonly exitCode?: number;
	/** 原样进页的正文。 */
	readonly content: string;
};

/** 一个落在 pi turn 边界上的最小分组，页边界只能落在分组之后。 */
export type PageTurn = {
	readonly entries: readonly PageEntry[];
};

export type PageLimits = {
	readonly minTokens: number;
	readonly maxBytes: number;
	/** 本次划分的起始页号，默认 1。跨压缩递增由调用方给。 */
	readonly firstPage?: number;
};

export type PagePlan = {
	readonly number: number;
	readonly from: number;
	readonly to: number;
	readonly task: string;
	readonly turns: readonly PageTurn[];
	readonly tokens: number;
	readonly bytes: number;
};

export type PagePrompts = {
	readonly pageHeading: string;
	readonly taskLine: string;
};

export type PageWriteTarget = {
	/** 已解析的 pages.dir。 */
	readonly dir: string;
	readonly sessionId: string;
	readonly branchLeafId: string;
	readonly prompt?: PagePrompts;
};

export type PageMeta = {
	readonly number: number;
	readonly from: number;
	readonly to: number;
	readonly task: string;
};

/** 估算口径：CJK 一字约 1 token，其余约 4 字符 1 token。 */
export function estimateTokens(text: string): number {
	const cjk = text.match(CJK)?.length ?? 0;
	return cjk + Math.ceil((text.length - cjk) / 4);
}

/**
 * 从冷区第一轮正向累加 pi turn：加入当前轮后达到 token 或字节上限就封页。
 * 边界只落在整轮之后；单轮自身超限时独立成页。没有 user 的页继承上一页任务。
 */
export function planPages(
	turns: readonly PageTurn[],
	limits: PageLimits,
): PagePlan[] {
	const firstPage = limits.firstPage ?? 1;
	const pages: PagePlan[] = [];
	let current: PageTurn[] = [];
	let tokens = 0;
	let bytes = 0;
	let task: string | undefined;
	let previousTask = "";

	const seal = (): void => {
		if (current.length === 0) return;
		const first = current[0]?.entries[0];
		const last = current.at(-1)?.entries.at(-1);
		if (first === undefined || last === undefined) return;
		const sealedTask = task ?? previousTask;
		previousTask = sealedTask;
		pages.push({
			number: firstPage + pages.length,
			from: first.index,
			to: last.index,
			task: sealedTask,
			turns: current,
			tokens,
			bytes,
		});
		current = [];
		tokens = 0;
		bytes = 0;
		task = undefined;
	};

	for (const turn of turns) {
		if (turn.entries.length === 0) continue;
		const body = renderTurn(turn);
		const turnTokens = estimateTokens(body);
		const turnBytes = UTF8.encode(body).byteLength;
		// 自身越限的 turn 必须独占一页：先封掉前面未达阈值的页，再把它单独加进来。
		if (
			current.length > 0 &&
			(turnTokens >= limits.minTokens || turnBytes >= limits.maxBytes)
		) {
			seal();
		}
		current.push(turn);
		tokens += turnTokens;
		bytes += turnBytes;
		const latestUser = latestUserLine(turn);
		if (latestUser !== undefined) task = latestUser;
		if (tokens >= limits.minTokens || bytes >= limits.maxBytes) seal();
	}
	seal();
	return pages;
}

/** 页文件路径：<dir>/<sessionId 前 8 位>/<分支叶子 id 前 8 位>/p<序号>-t<from>-<to>-<指纹>.md。 */
function pagePath(
	page: PagePlan,
	target: PageWriteTarget,
	fingerprint: string,
): string {
	const directory = join(
		target.dir,
		segment(target.sessionId),
		segment(target.branchLeafId),
	);
	return join(
		directory,
		`p${pad(page.number)}-t${page.from}-${page.to}-${fingerprint}.md`,
	);
}

/** 原件落盘：同路径二次写入直接跳过，绝不覆盖。返回页文件的绝对路径。 */
export async function writePage(
	page: PagePlan,
	target: PageWriteTarget,
): Promise<string> {
	const prompt = target.prompt ?? DEFAULTS.prompt;
	const content = renderPage(page, prompt);
	const fingerprint = await fingerprintOf(content);
	const path = pagePath(page, target, fingerprint);
	await mkdir(dirname(path), { recursive: true });
	await writeImmutable(path, content);
	await rememberNextPage(target, page.number);
	return path;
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

/**
 * 下一个可用页号。页号跨压缩与分支递增：取页内计数器、本次产物与磁盘上全部页号的最大值。
 * 计数器从不清零，页文件被清理后也不会复用旧号。
 */
export async function nextPageNumber(
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
	used: readonly number[] = [],
): Promise<number> {
	const directory = sessionDirectory(target);
	const counter = await readNextPage(directory);
	const numbers = await pageNumbersInSession(directory);
	return Math.max(
		1,
		counter,
		...used.map((number) => number + 1),
		...numbers.map((number) => number + 1),
	);
}

function sessionDirectory(
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
): string {
	return join(target.dir, segment(target.sessionId));
}

async function readNextPage(directory: string): Promise<number> {
	try {
		const raw = await readFile(join(directory, NEXT_PAGE_FILE), "utf8");
		const next = Number.parseInt(raw.trim(), 10);
		return Number.isSafeInteger(next) && next > 0 ? next : 1;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return 1;
		throw error;
	}
}

async function rememberNextPage(
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
	pageNumber: number,
): Promise<void> {
	const directory = sessionDirectory(target);
	await mkdir(directory, { recursive: true });
	const current = await readNextPage(directory);
	if (pageNumber + 1 > current) {
		await writeFile(
			join(directory, NEXT_PAGE_FILE),
			String(pageNumber + 1),
			"utf8",
		);
	}
}

async function pageNumbersInSession(directory: string): Promise<number[]> {
	const numbers: number[] = [];
	for (const leaf of await leafNames(directory)) {
		let names: string[];
		try {
			names = await readdir(join(directory, leaf));
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
			throw error;
		}
		for (const name of names) {
			const matched = PAGE_FILE.exec(name);
			if (matched?.[1] !== undefined) numbers.push(Number(matched[1]));
		}
	}
	return numbers;
}

async function leafNames(directory: string): Promise<string[]> {
	try {
		const entries = await readdir(directory, { withFileTypes: true });
		return entries
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
}

function renderPage(page: PagePlan, prompt: PagePrompts): string {
	const heading = prompt.pageHeading.replaceAll("{id}", `p${pad(page.number)}`);
	const task = prompt.taskLine.replaceAll("{task}", page.task);
	const body = page.turns.map(renderTurn).join("\n\n");
	return `${heading}\n${task}\n\n${body}\n`;
}

/** 每个条目一个 ## t<n> 标题；标题里没有的字段不写。 */
function renderTurn(turn: PageTurn): string {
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

function latestUserLine(turn: PageTurn): string | undefined {
	let latest: string | undefined;
	for (const entry of turn.entries) {
		if (entry.role === "user") latest = truncate(firstLine(entry.content));
	}
	return latest;
}

function firstLine(text: string): string {
	return (text.split(/\r?\n/, 1)[0] ?? "").trim();
}

function truncate(text: string): string {
	const chars = Array.from(text);
	return chars.length <= TASK_CHARS
		? text
		: chars.slice(0, TASK_CHARS).join("");
}

/** 会话与分支 id 进路径前先白名单化，再取前 8 位，守住 Windows 路径与目录穿越。 */
function segment(raw: string): string {
	const replaced = raw.replaceAll(SAFE_SEGMENT, "_").slice(0, SEGMENT_CHARS);
	return replaced === "" || replaced === "." || replaced === ".."
		? "default"
		: replaced;
}

function pad(number: number): string {
	return String(number).padStart(3, "0");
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

async function readText(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch {
		return undefined;
	}
}

let tempSeq = 0;

function tempPath(path: string): string {
	tempSeq += 1;
	const suffix = Math.random().toString(36).slice(2, 10);
	return `${path}.${process.pid}.${tempSeq}.${suffix}.tmp`;
}

/**
 * 先写同目录临时文件，再 link 到目标：目标一次可见即完整，已存在则回 EEXIST 跳过。
 * 原件不可变由文件系统判定，二次写不改 mtime。
 */
async function writeImmutable(path: string, content: string): Promise<void> {
	const temp = tempPath(path);
	try {
		await writeFile(temp, content, "utf8");
		await link(temp, path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
	} finally {
		await rm(temp, { force: true });
	}
}
