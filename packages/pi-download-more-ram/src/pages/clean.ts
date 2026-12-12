import { readdir, readFile, rmdir, stat, unlink } from "node:fs/promises";
import { join, win32 } from "node:path";
import { indexLinks } from "./navigation.ts";
import { leafNames, rememberDeletedPages } from "./number.ts";
import {
	INDEX_FILE,
	PAGE_FILE,
	pageNamesIn,
	segment,
	sessionDirectory,
} from "./path.ts";
import type { PageWriteTarget } from "./types.ts";

const DAY_MS = 86_400_000;

/** 页名含会话内唯一页号。按文件名匹配，兼容旧目录中的不同路径分隔符。 */
async function protectedNames(
	references: Iterable<string>,
): Promise<Set<string>> {
	const names = new Set<string>();
	const indexes = new Set<string>();
	const depths = new Map<string, number>();
	for (const path of references) {
		const name = win32.basename(path);
		if (INDEX_FILE.test(name)) indexes.add(path);
		else names.add(name);
	}
	// 旧目录可能只在 index 里留下指针。先读完全部引用，读失败时不删任何页。
	async function protect(path: string, parentDepth: number): Promise<void> {
		const seen = depths.get(path);
		if (seen !== undefined) {
			if (seen >= parentDepth) throw new Error(`invalid index depth: ${path}`);
			return;
		}
		const content = await readFile(path, "utf8");
		const links = indexLinks(content);
		if (links) {
			const depth = 1 + Math.max(...links.map((link) => link.depth));
			if (depth >= parentDepth) throw new Error(`invalid index depth: ${path}`);
			depths.set(path, depth);
			for (const link of links) await protect(link.path, depth);
			return;
		}
		depths.set(path, 0);
		const pages = [...pageNamesIn(content)];
		if (!pages.length) throw new Error(`no page references in index: ${path}`);
		for (const name of pages) names.add(name);
	}
	for (const path of indexes) await protect(path, Infinity);
	return names;
}

/** 只删除已过期、没有归档引用的标准页文件。 */
export async function cleanExpiredPages(
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
	retentionDays: number,
	{
		entryIds,
		references,
		now = Date.now(),
	}: {
		entryIds: readonly string[];
		references: Iterable<string>;
		now?: number;
	},
): Promise<number> {
	if (retentionDays <= 0) return 0;
	// UUIDv7 会话可能共享前八位。只清理叶子 id 属于本会话的目录。
	const leaves = new Set(entryIds.map(segment));
	const keep = await protectedNames(references);
	const cutoff = now - retentionDays * DAY_MS;
	const directory = sessionDirectory(target);
	let removed = 0;
	for (const leaf of await leafNames(directory)) {
		if (!leaves.has(leaf)) continue;
		const branch = join(directory, leaf);
		let names: string[];
		try {
			names = await readdir(branch);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
			throw error;
		}
		const expired: string[] = [];
		let largest = 0;
		for (const name of names) {
			const match = PAGE_FILE.exec(name);
			if (!match || keep.has(name)) continue;
			const path = join(branch, name);
			try {
				const info = await stat(path);
				if (!info.isFile() || info.mtimeMs >= cutoff) continue;
				expired.push(path);
				largest = Math.max(largest, Number(match[1]));
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			}
		}
		// 上次写入可能在创建页后、推进计数器前中断。
		if (expired.length) await rememberDeletedPages(target, largest);
		for (const path of expired) {
			try {
				await unlink(path);
				removed += 1;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			}
		}
		try {
			if ((await readdir(branch)).length === 0) await rmdir(branch);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code !== "ENOENT" && code !== "ENOTEMPTY") throw error;
		}
	}
	return removed;
}
