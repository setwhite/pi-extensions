import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Saved } from "./types.ts";

/** 改了 Saved 或解析规则就加一，旧缓存直接作废。 */
const VERSION = 1;

/** 缓存只为少发请求：缺失、损坏或版本不对都当作没有。 */
export async function readCache(path: string): Promise<Saved | undefined> {
	try {
		const { version, saved } = JSON.parse(await readFile(path, "utf8"));
		if (
			version !== VERSION ||
			typeof saved.checkedAt !== "number" ||
			typeof saved.revision !== "string" ||
			!Array.isArray(saved.snapshot.events)
		)
			return undefined;
		return saved;
	} catch {
		return undefined;
	}
}

/** 先写临时文件再改名，别的 Pi 进程不会读到半份。写不进去就各查各的。 */
export async function writeCache(path: string, saved: Saved): Promise<void> {
	const temporary = `${path}.${randomUUID()}.tmp`;
	try {
		await mkdir(dirname(path), { recursive: true });
		await writeFile(temporary, JSON.stringify({ version: VERSION, saved }));
		await rename(temporary, path);
	} catch {
		await rm(temporary, { force: true }).catch(() => undefined);
	}
}
