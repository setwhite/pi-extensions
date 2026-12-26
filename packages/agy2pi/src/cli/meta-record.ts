import { open, rm } from "node:fs/promises";
import { join } from "node:path";
import type { RunMeta } from "pi-herdr-subagents-lite/protocol";
import { readRunMeta, writeRunMeta } from "pi-herdr-subagents-lite/protocol";
import type { RunRecord, RunStatus } from "pi-herdr-subagents-lite/run";

/** run.json → 内存记录：等待相关字段只属于本进程，从盘上读不到。 */
export function recordOf(meta: RunMeta): RunRecord {
	return {
		id: meta.id,
		runKey: meta.runKey,
		status: meta.status,
		paneId: meta.paneId,
		sessionFile: meta.sessionFile,
		runDir: meta.runDir,
		cwd: meta.cwd,
		args: meta.args,
		env: meta.env,
		kind: meta.kind,
		worktree: meta.worktree,
		worktreeCleanup: meta.worktreeCleanup,
		seq: meta.seq,
		pendingSteer: undefined,
		interruptDeadline: undefined,
		wake: undefined,
		generation: meta.generation,
	};
}

/** 内存记录 → run.json：updatedAt 由调用方的时钟决定。 */
export function metaOf(record: RunRecord, updatedAt: number): RunMeta {
	return {
		version: 1,
		id: record.id,
		runKey: record.runKey,
		status: record.status,
		paneId: record.paneId,
		sessionFile: record.sessionFile,
		runDir: record.runDir,
		cwd: record.cwd,
		args: record.args,
		env: record.env,
		kind: record.kind,
		worktree: record.worktree,
		worktreeCleanup: record.worktreeCleanup,
		seq: record.seq,
		generation: record.generation,
		updatedAt,
	};
}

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
