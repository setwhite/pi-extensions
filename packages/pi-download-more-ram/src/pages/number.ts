import { mkdir, readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { replaceCounter, writeImmutable } from "./io.ts";
import {
	INDEX_FILE,
	indexPathFor,
	NEXT_PAGE_FILE,
	PAGE_FILE,
	segment,
	sessionDirectory,
	TOOLS_DIR,
} from "./path.ts";
import type { PageWriteTarget } from "./types.ts";

// 只在删除页前更新。主计数器损坏时，已删页无法从文件名恢复。
const CLEANUP_FLOOR = ".next-page-floor";

export async function nextPageNumber(
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
	used: readonly number[] = [],
): Promise<number> {
	const directory = sessionDirectory(target);
	const [{ next }, numbers] = await Promise.all([
		readCounters(directory),
		pageNumbersInSession(directory),
	]);
	return Math.max(
		next,
		...used.map((number) => number + 1),
		...numbers.map((number) => number + 1),
	);
}

async function readCounters(directory: string) {
	const primary = await readCounter(directory, NEXT_PAGE_FILE);
	let floor: number | undefined;
	try {
		floor = await readCounter(directory, CLEANUP_FLOOR);
	} catch (error) {
		// 清理记录损坏时，只有可用的主计数器能证明已删除页的编号上限。
		if (primary === undefined) throw error;
	}
	return { primary, floor, next: Math.max(primary ?? 1, floor ?? 1) };
}

async function readCounter(
	directory: string,
	file: string,
): Promise<number | undefined> {
	try {
		const raw = await readFile(join(directory, file), "utf8");
		const next = Number(raw.trim());
		if (Number.isSafeInteger(next) && next > 0) return next;
		throw new Error(`invalid archive counter: ${file}`);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		if (file === NEXT_PAGE_FILE) return undefined;
		throw error;
	}
}

export async function rememberNextPage(
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
	pageNumber: number,
): Promise<void> {
	const directory = sessionDirectory(target);
	await mkdir(directory, { recursive: true });
	const current = await readCounter(directory, NEXT_PAGE_FILE);
	if (pageNumber + 1 > (current ?? 1)) {
		await replaceCounter(join(directory, NEXT_PAGE_FILE), pageNumber + 1);
	}
}

export async function rememberDeletedPages(
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
	largest: number,
): Promise<void> {
	const directory = sessionDirectory(target);
	const { primary, floor, next } = await readCounters(directory);
	const required = Math.max(next, largest + 1);
	if (primary !== required)
		await replaceCounter(join(directory, NEXT_PAGE_FILE), required);
	if (floor !== required)
		await replaceCounter(join(directory, CLEANUP_FLOOR), required);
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

export async function leafNames(directory: string): Promise<string[]> {
	try {
		const entries = await readdir(directory, { withFileTypes: true });
		return entries
			.filter((entry) => entry.isDirectory() && entry.name !== TOOLS_DIR)
			.map((entry) => entry.name);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
}

/** 当前叶子目录里下一个 index 序号；已有 indexRef 时由调用方把它的序号一并传入。 */
export async function nextIndexNumber(
	target: Pick<PageWriteTarget, "dir" | "sessionId" | "branchLeafId">,
	used: readonly number[] = [],
): Promise<number> {
	let largest = 0;
	try {
		for (const name of await readdir(
			join(target.dir, segment(target.sessionId), segment(target.branchLeafId)),
		)) {
			const matched = INDEX_FILE.exec(name);
			if (matched?.[1] !== undefined) {
				largest = Math.max(largest, Number(matched[1]));
			}
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	return Math.max(1, largest + 1, ...used.map((number) => number + 1));
}

/** 预热时选定的序号可能在提交前被占用，写入时仍须校验冲突。 */
export async function writeIndexFile(
	target: Pick<PageWriteTarget, "dir" | "sessionId" | "branchLeafId">,
	number: number,
	content: string,
): Promise<string> {
	const path = indexPathFor(target, number);
	await mkdir(dirname(path), { recursive: true });
	await writeImmutable(path, content.endsWith("\n") ? content : `${content}\n`);
	return path;
}
