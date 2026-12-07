/**
 * 过期判定：mtime 严格早于 `now - retentionMs` 才算过期。
 * 保留期 0 表示关闭清理，任何文件都不过期。核收 `now`，不读时钟。
 */
export function isExpired(
	mtimeMs: number,
	now: number,
	retentionMs: number,
): boolean {
	return retentionMs > 0 && mtimeMs < now - retentionMs;
}
