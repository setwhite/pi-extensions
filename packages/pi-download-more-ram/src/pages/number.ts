import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeImmutable } from "./io.ts";
import {
	INDEX_FILE,
	indexPathFor,
	NEXT_PAGE_FILE,
	PAGE_FILE,
	segment,
	sessionDirectory,
} from "./path.ts";
import type { PageWriteTarget } from "./types.ts";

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

async function readNextPage(directory: string): Promise<number> {
	try {
		const raw = await readFile(join(directory, NEXT_PAGE_FILE), "utf8");
		const next = Number.parseInt(raw.trim(), 10);
		return Number.isSafeInteger(next) && next > 0 ? next : 1;
	} catch {
		// 缺失、EACCES、EISDIR 与坏值同档：退回磁盘扫描，不让读计数器拖垮整轮压缩。
		return 1;
	}
}

export async function rememberNextPage(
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

export async function leafNames(directory: string): Promise<string[]> {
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

/** 搬运行原样落盘；编号由 nextIndexNumber 保证不重复。 */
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
