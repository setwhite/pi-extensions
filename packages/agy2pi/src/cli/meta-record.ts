import type { RunMeta } from "pi-herdr-subagents-lite/protocol";
import { writeRunMeta } from "pi-herdr-subagents-lite/protocol";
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

/**
 * 接管：代次先递增并原子写盘，别人才知道本进程拿到控制权。
 * 旧等待进程读盘发现代次更大就让位，不关 pane 也不改写状态。
 */
export async function takeOver(
	meta: RunMeta,
	patch: { status?: RunStatus; updatedAt: number },
): Promise<RunMeta> {
	const next: RunMeta = {
		...meta,
		status: patch.status ?? meta.status,
		generation: meta.generation + 1,
		updatedAt: patch.updatedAt,
	};
	await writeRunMeta(meta.runDir, next);
	return next;
}
