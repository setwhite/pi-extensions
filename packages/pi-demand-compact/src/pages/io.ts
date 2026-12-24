import { link, readFile, rename, rm, writeFile } from "node:fs/promises";

export async function readText(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

let tempSeq = 0;

function tempPath(path: string): string {
	tempSeq += 1;
	const suffix = Math.random().toString(36).slice(2, 10);
	return `${path}.${process.pid}.${tempSeq}.${suffix}.tmp`;
}

/** 同目录临时文件写完才发布，避免页、索引或计数器在中断后只剩半份。 */
async function publish(
	path: string,
	content: string,
	install: (temp: string, path: string) => Promise<void>,
): Promise<void> {
	const temp = tempPath(path);
	try {
		await writeFile(temp, content, "utf8");
		await install(temp, path);
	} finally {
		await rm(temp, { force: true });
	}
}

export function replaceCounter(path: string, next: number): Promise<void> {
	return publish(path, String(next), rename);
}

/** link 排他创建。只有原文逐字节相同时，已存在的文件才算提交成功。 */
export function writeImmutable(path: string, content: string): Promise<void> {
	return publish(path, content, async (temp, destination) => {
		try {
			await link(temp, destination);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			const existing = await readFile(destination);
			if (!existing.equals(Buffer.from(content))) {
				throw new Error(`archive content conflict: ${destination}`, {
					cause: error,
				});
			}
		}
	});
}
