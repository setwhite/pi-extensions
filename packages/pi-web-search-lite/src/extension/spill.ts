import { pruneSpillRoot } from "../tools/index.ts";

/** 本会话之外的旧 spill 目录到 7 天就删；清理失败不阻塞启动。 */
export function cleanupSpill(root: string): void {
	void pruneSpillRoot(root).catch((error: unknown) => {
		const message = error instanceof Error ? error.message : String(error);
		console.warn(`[pi-web-search-lite] spill cleanup failed: ${message}`);
	});
}
