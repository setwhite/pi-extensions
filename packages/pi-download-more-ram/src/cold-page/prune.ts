import { isExpired } from "./expiry.ts";
import { removeFiles, storedFiles } from "./inventory.ts";

/** 清理入参：时钟由外注入，保留期 0 表示关闭。 */
export interface PruneOptions {
	agentDir: string;
	now: number;
	pageRetentionMs: number;
}

/**
 * 启动时惰性清理一次：删 mtime 早于 `now - pageRetentionMs` 的页面与缓存。
 * 目录本身不动，目录不存在就是 0。返回删掉的份数。
 */
export async function pruneColdPages(options: PruneOptions): Promise<number> {
	const { agentDir, now, pageRetentionMs } = options;
	if (pageRetentionMs === 0) return 0;
	const files = await storedFiles(agentDir);
	const expired = files
		.filter((file) => isExpired(file.mtimeMs, now, pageRetentionMs))
		.map((file) => file.path);
	await removeFiles(expired);
	return expired.length;
}
