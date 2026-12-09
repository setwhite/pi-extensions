import { link, readFile, rm, writeFile } from "node:fs/promises";

export async function readText(path: string): Promise<string | undefined> {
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
export async function writeImmutable(
	path: string,
	content: string,
): Promise<void> {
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
