import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { contentFingerprint } from "./fingerprint.ts";
import type { PageFiles, PageTarget } from "./page.ts";
import { pageFiles } from "./paths.ts";

let tempSeq = 0;

/** rename 覆盖同一目标时内核可能短暂拒绝：这几个码值得退避重试，其余直接上抛。 */
const TRANSIENT = new Set(["EPERM", "EACCES", "EBUSY"]);
const RENAME_ATTEMPTS = 5;

/** 同目标写入串行：Windows 上两个 rename 撞同一目标，输的一方拿 EPERM。 */
const queues = new Map<string, Promise<void>>();

/**
 * 同一路径的写任务排队，后一个等前一个落盘完再开始。
 * 队列项在自己跑完时清掉，map 不会随路径数无限长。
 */
function serialize(path: string, task: () => Promise<void>): Promise<void> {
	const previous = queues.get(path) ?? Promise.resolve();
	const current = previous.then(task);
	const tail = current.then(
		() => undefined,
		() => undefined,
	);
	const cleanup = tail.then(() => {
		if (queues.get(path) === cleanup) queues.delete(path);
	});
	queues.set(path, cleanup);
	return current;
}

/** rename 的瞬态失败退避后重试：单进程已串行，这一步兜住跨进程的并发写者。 */
async function renameWithRetry(from: string, to: string): Promise<void> {
	for (let attempt = 1; ; attempt += 1) {
		try {
			await rename(from, to);
			return;
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code ?? "";
			if (attempt >= RENAME_ATTEMPTS || !TRANSIENT.has(code)) throw error;
			await new Promise((resolve) => setTimeout(resolve, attempt * 5));
		}
	}
}

/** 临时文件名带 pid、自增序号与随机后缀：并发写同一目标时不会互相删掉对方的临时文件。 */
function tempPath(path: string): string {
	tempSeq += 1;
	const suffix = Math.random().toString(36).slice(2, 10);
	return `${path}.${process.pid}.${tempSeq}.${suffix}.tmp`;
}

/**
 * 原件落盘：先写同目录临时文件，再 link 到目标，目标一次可见即完整。
 * 目标已存在时 link 回 EEXIST 直接跳过：「同主键只落一次」由文件系统判定，
 * 二次写不改 mtime，并发同 key 竞争也只有一方拿到文件。原件绝不覆盖。
 */
export async function writeImmutable(
	path: string,
	body: string,
): Promise<void> {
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

/**
 * 派生缓存落盘：同目录临时文件加 rename 原子覆盖。
 * 缓存是可重算的派生品，坏一次就永久卡死才是 bug：覆盖让重算自然自愈，
 * 读方要么看到旧内容、要么看到新内容，永远看不到半份。
 * 同一目标的多写者在进程内排队，跨进程的并发撞车由 rename 重试兜住。
 */
export async function writeReplacing(
	path: string,
	body: string,
): Promise<void> {
	await serialize(path, async () => {
		const temp = tempPath(path);
		try {
			await writeFile(temp, body, "utf8");
			await renameWithRetry(temp, path);
		} finally {
			await rm(temp, { force: true });
		}
	});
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
		target.kind,
		target.entryId,
		fingerprint,
	);
}

/** 原件落盘。返回两份路径，压缩与预热都复用它们。 */
export async function writePage(target: PageTarget): Promise<PageFiles> {
	const files = await filesFor(target);
	await mkdir(files.directory, { recursive: true });
	await writeImmutable(files.page, target.content);
	return files;
}

/** 读回原件。未写过就是未命中，返回 undefined。 */
export async function readPage(
	target: PageTarget,
): Promise<string | undefined> {
	const files = await filesFor(target);
	return await readText(files.page);
}
