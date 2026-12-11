import { readdir, rmdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { leafNames } from "./number.ts";
import { PAGE_FILE, sessionDirectory } from "./path.ts";
import type { PageWriteTarget } from "./types.ts";

const DAY_MS = 86_400_000;

/**
 * 清理当前会话超过 retentionDays 的页文件。只删标准页文件；
 * <session8>/.next-page 永远不碰，空叶子目录清掉，页号仍向前推进。
 */
export async function cleanExpiredPages(
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
	retentionDays: number,
	now: number = Date.now(),
): Promise<number> {
	if (retentionDays <= 0) return 0;
	const cutoff = now - retentionDays * DAY_MS;
	const directory = sessionDirectory(target);
	let removed = 0;
	for (const leaf of await leafNames(directory)) {
		const branch = join(directory, leaf);
		let names: string[];
		try {
			names = await readdir(branch);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
			throw error;
		}
		for (const name of names) {
			if (!PAGE_FILE.test(name)) continue;
			const path = join(branch, name);
			try {
				const info = await stat(path);
				if (info.mtimeMs >= cutoff) continue;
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
