import type { RunMeta } from "../protocol/index.ts";
import type { RunRecord } from "./state.ts";

/** run.json → 内存记录：等待相关字段只属于本进程，从盘上读不到。 */
export function recordOf(meta: RunMeta): RunRecord {
	const { version: _version, updatedAt: _updatedAt, ...durable } = meta;
	return {
		...durable,
		paneId: meta.paneId,
		worktree: meta.worktree,
		worktreeCleanup: meta.worktreeCleanup,
		pendingSteer: undefined,
		interruptDeadline: undefined,
		wake: undefined,
	};
}

/** 内存记录 → run.json：updatedAt 由调用方的时钟决定。 */
export function metaOf(record: RunRecord, updatedAt: number): RunMeta {
	const {
		pendingSteer: _pendingSteer,
		interruptDeadline: _interruptDeadline,
		wake: _wake,
		...durable
	} = record;
	return { version: 1, ...durable, updatedAt };
}
