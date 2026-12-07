import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { StoredFile } from "./page.ts";
import { pagesDirectory } from "./paths.ts";

function codeOf(error: unknown): string | undefined {
	return (error as NodeJS.ErrnoException).code;
}

/** 列目录。目录不存在时返回空表，顺手把「还没有冷页」变成无操作。 */
function entriesIn(directory: string) {
	return readdir(directory, { withFileTypes: true }).catch(
		(error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") return [];
			throw error;
		},
	);
}

async function mtimeOf(path: string): Promise<number | undefined> {
	try {
		return (await stat(path)).mtimeMs;
	} catch (error) {
		if (codeOf(error) === "ENOENT") return undefined;
		throw error;
	}
}

/** 冷页文件与其 mtime，供惰性清理判定。只走 pages/<session>/ 两层，不建目录。 */
export async function storedFiles(agentDir: string): Promise<StoredFile[]> {
	const pages = pagesDirectory(agentDir);
	const found: StoredFile[] = [];
	for (const session of await entriesIn(pages)) {
		if (!session.isDirectory()) continue;
		const directory = join(pages, session.name);
		for (const entry of await entriesIn(directory)) {
			if (!entry.isFile()) continue;
			const path = join(directory, entry.name);
			const mtimeMs = await mtimeOf(path);
			if (mtimeMs !== undefined) found.push({ path, mtimeMs });
		}
	}
	return found;
}

/** 批量删除文件。文件已不在不算失败；目录一律不动。 */
export async function removeFiles(paths: readonly string[]): Promise<void> {
	for (const path of paths) await rm(path, { force: true });
}
