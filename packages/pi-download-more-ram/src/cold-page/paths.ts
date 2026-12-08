import { join } from "node:path";
import { dataDir } from "../config/index.ts";
import type { CacheKind, PageFiles, PageKind } from "./page.ts";

/** spec 的会话键白名单：其余字符一律换成 `_`。 */
const UNSAFE = /[^A-Za-z0-9._-]/g;
/** 单段最多这么多字符，远超真实会话 ID 与条目 ID，同时守住 Windows 路径上限。 */
const MAX_SEGMENT = 64;

/**
 * 一段路径字符：白名单之外换 `_`，再截断到 64 字符；空、`.`、`..` 退化成 fallback。
 * 截断是 Windows 260 字符上限的根源解法：单段最多 64，加上 16 位指纹永远拼得下；
 * 内容指纹随段尾一起出现，同前缀的两个长 ID 也不会落到同一个文件。
 */
function segment(raw: string, fallback: string): string {
	const replaced = raw.replaceAll(UNSAFE, "_").slice(0, MAX_SEGMENT);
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

/** 一个会话的冷页目录；一页都没写时 details.directory 也用它。 */
export function sessionPagesDirectory(
	agentDir: string,
	sessionId: string,
): string {
	return join(pagesDirectory(agentDir), sessionKey(sessionId));
}

/**
 * 原件与配套缓存同目录同前缀，只靠扩展名区分。
 * 前缀写 kind：turn- / entry-，同 entryId 的两种语义从文件名层就分开。
 */
export function pageFiles(
	agentDir: string,
	sessionId: string,
	kind: PageKind,
	entryId: string,
	fingerprint: string,
): PageFiles {
	const directory = sessionPagesDirectory(agentDir, sessionId);
	const stem = `${kind}-${segment(entryId, "entry")}-${fingerprint}`;
	return {
		directory,
		page: join(directory, `${stem}.md`),
		summary: join(directory, `${stem}.summary.json`),
	};
}

/** 摘要缓存路径：只落 `<kind>-<id>-<fingerprint>.summary.json`，同目录存放，无 `.md` 原件。 */
export function cacheFile(
	agentDir: string,
	sessionId: string,
	kind: CacheKind,
	id: string,
	fingerprint: string,
): { directory: string; path: string } {
	const directory = sessionPagesDirectory(agentDir, sessionId);
	const stem = `${kind}-${segment(id, "cache")}-${fingerprint}`;
	return { directory, path: join(directory, `${stem}.summary.json`) };
}
