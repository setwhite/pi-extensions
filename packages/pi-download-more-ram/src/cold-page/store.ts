import { link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { contentFingerprint } from "./fingerprint.ts";
import type { PageFiles, PageTarget } from "./page.ts";
import { pageFiles } from "./paths.ts";

let tempSeq = 0;

/** 临时文件名带 pid、自增序号与随机后缀：并发写同一目标时不会互相删掉对方的临时文件。 */
function tempPath(path: string): string {
	tempSeq += 1;
	const suffix = Math.random().toString(36).slice(2, 10);
	return `${path}.${process.pid}.${tempSeq}.${suffix}.tmp`;
}

/**
 * 原子落盘且幂等：先写同目录临时文件，再 link 到目标。目标已存在时 link 回 EEXIST，
 * 「同主键只落一次」由文件系统判定，二次写不改 mtime，并发同 key 竞争也只有一方拿到文件。
 */
export async function writeOnce(path: string, body: string): Promise<void> {
	const temp = tempPath(path);
	try {
		await writeFile(temp, body, "utf8");
		await link(temp, path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
	} finally {
		await rm(temp, { force: true });
	}
}

/** 读文本。缺失、权限、编码问题一律当未命中：读回不抛错是 spec 的硬约定。 */
export async function readText(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch {
		return undefined;
	}
}

/** 一份冷页落盘到哪儿：内容定指纹，其余由 paths 拼。 */
export async function filesFor(target: PageTarget): Promise<PageFiles> {
	const fingerprint = await contentFingerprint(target.content);
	return pageFiles(
		target.agentDir,
		target.sessionId,
		target.entryId,
		fingerprint,
	);
}

/** 原件落盘。返回两份路径，压缩与预热都复用它们。 */
export async function writePage(target: PageTarget): Promise<PageFiles> {
	const files = await filesFor(target);
	await mkdir(files.directory, { recursive: true });
	await writeOnce(files.page, target.content);
	return files;
}

/** 读回原件。未写过就是未命中，返回 undefined。 */
export async function readPage(
	target: PageTarget,
): Promise<string | undefined> {
	const files = await filesFor(target);
	return await readText(files.page);
}
