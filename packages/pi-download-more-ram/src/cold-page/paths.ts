import { join } from "node:path";
import { dataDir } from "../config/index.ts";
import type { PageFiles } from "./page.ts";

/** spec 的会话键白名单：其余字符一律换成 `_`。 */
const UNSAFE = /[^A-Za-z0-9._-]/g;

/**
 * 一段路径字符：白名单之外换 `_`；空、`.`、`..` 退化成 fallback。
 * 拼出来的路径因此永远逃不出 parent 目录。
 */
function segment(raw: string, fallback: string): string {
	const replaced = raw.replaceAll(UNSAFE, "_");
	return replaced === "" || replaced === "." || replaced === ".."
		? fallback
		: replaced;
}

/** 会话 ID 的白名单替换结果；空 ID 按 spec 用 default。 */
export function sessionKey(sessionId: string): string {
	return segment(sessionId, "default");
}

/** 所有冷页的根目录；清理只按会话目录逐层看，不动它本身。 */
export function pagesDirectory(agentDir: string): string {
	return join(dataDir(agentDir), "pages");
}

/** 原件与预热缓存同目录同前缀，只靠扩展名区分。 */
export function pageFiles(
	agentDir: string,
	sessionId: string,
	entryId: string,
	fingerprint: string,
): PageFiles {
	const directory = join(pagesDirectory(agentDir), sessionKey(sessionId));
	const stem = `${segment(entryId, "entry")}-${fingerprint}`;
	return {
		directory,
		page: join(directory, `${stem}.md`),
		summary: join(directory, `${stem}.summary.json`),
	};
}
