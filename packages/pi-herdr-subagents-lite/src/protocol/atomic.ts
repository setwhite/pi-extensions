import { rename, rm, writeFile } from "node:fs/promises";

const RENAME_ATTEMPTS = 5;
const RETRY_BASE_MS = 20;

export interface AtomicIo {
	rename(from: string, to: string): Promise<void>;
	delay(ms: number): Promise<void>;
}

function sleep(ms: number): Promise<void> {
	// 不能 unref：Windows 上 rename 退避重试可能是在途的唯一动作，短命进程必须活到重试完成。
	return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

export const DEFAULT_IO: AtomicIo = { rename, delay: sleep };

function isBusy(error: unknown): boolean {
	const code = (error as NodeJS.ErrnoException).code;
	return code === "EPERM" || code === "EBUSY";
}

async function replace(
	temp: string,
	path: string,
	io: AtomicIo,
): Promise<void> {
	for (let attempt = 0; ; attempt += 1) {
		try {
			await io.rename(temp, path);
			return;
		} catch (error) {
			// Windows 上目标文件被短暂占用时 rename 会回 EPERM / EBUSY：退避重试有限次。
			if (!isBusy(error) || attempt + 1 >= RENAME_ATTEMPTS) {
				throw error;
			}
			await io.delay(RETRY_BASE_MS * 2 ** attempt);
		}
	}
}

let tempCounter = 0;

/**
 * 原子替换：临时文件名带 pid、自增序号与随机后缀，并发写同名目标不会互相删掉对方的临时文件。
 * result.json、questions.json、output 与 outbox 走同一条路径，读者永远读不到半截文件。
 */
export async function writeAtomic(
	path: string,
	body: string,
	io: AtomicIo = DEFAULT_IO,
): Promise<void> {
	tempCounter += 1;
	const suffix = Math.random().toString(36).slice(2, 10);
	const temp = `${path}.${process.pid}.${tempCounter}.${suffix}.tmp`;
	try {
		await writeFile(temp, body, "utf8");
		await replace(temp, path, io);
	} catch (error) {
		await rm(temp, { force: true }).catch(() => undefined);
		throw error;
	}
}
