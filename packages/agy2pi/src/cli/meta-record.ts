import { open, rm } from "node:fs/promises";
import { join } from "node:path";
import type { RunMeta } from "pi-herdr-subagents-lite/protocol";
import { readRunMeta, writeRunMeta } from "pi-herdr-subagents-lite/protocol";
import {
	metaOf,
	type RunRecord,
	type RunStatus,
	recordOf,
} from "pi-herdr-subagents-lite/run";

export { metaOf, recordOf };

const LOCK_RETRY_MS = 5;
const LOCK_TIMEOUT_MS = 2_000;

function sameSnapshot(
	current: RunMeta | undefined,
	expected: RunMeta,
): boolean {
	return (
		current !== undefined &&
		current.generation === expected.generation &&
		current.status === expected.status &&
		current.seq === expected.seq &&
		current.paneId === expected.paneId &&
		current.worktreeCleanup === expected.worktreeCleanup &&
		current.updatedAt === expected.updatedAt
	);
}

async function withLock<T>(runDir: string, task: () => Promise<T>): Promise<T> {
	const path = join(runDir, "run.json.lock");
	const deadline = Date.now() + LOCK_TIMEOUT_MS;
	for (;;) {
		try {
			const handle = await open(path, "wx");
			try {
				return await task();
			} finally {
				await handle.close().catch(() => undefined);
				await rm(path, { force: true }).catch(() => undefined);
			}
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			if (Date.now() >= deadline) {
				throw new Error(`timed out locking ${runDir}/run.json`);
			}
			await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
		}
	}
}

/** 服务回调写盘前在锁内检查代次；返回 false 表示已有更新代次，不能覆盖。 */
export async function saveRecord(
	record: RunRecord,
	updatedAt: number,
): Promise<boolean> {
	return await withLock(record.runDir, async () => {
		const meta = metaOf(record, updatedAt);
		const current = await readRunMeta(record.runDir);
		if (current !== undefined && current.generation > meta.generation) {
			return false;
		}
		await writeRunMeta(record.runDir, meta);
		return true;
	});
}

/**
 * 接管：在锁内比对盘上快照，只有仍与读取时一致才递增代次并写盘。
 * 返回 undefined 表示别的进程已改写或接管，本进程必须让位，不能覆盖新状态。
 */
export async function takeOver(
	meta: RunMeta,
	patch: { status?: RunStatus; updatedAt: number },
): Promise<RunMeta | undefined> {
	return await withLock(meta.runDir, async () => {
		const current = await readRunMeta(meta.runDir);
		if (!sameSnapshot(current, meta)) return undefined;
		const next: RunMeta = {
			...meta,
			status: patch.status ?? meta.status,
			generation: meta.generation + 1,
			updatedAt: patch.updatedAt,
		};
		await writeRunMeta(meta.runDir, next);
		return next;
	});
}
