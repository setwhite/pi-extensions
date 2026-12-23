import { ToolError } from "./errors.ts";
import { closePaneOf } from "./pane.ts";
import {
	persist,
	type RunRecord,
	type RunState,
	transition,
	type WorktreeCleanup,
	wakeWatch,
} from "./state.ts";
import { reclaimWorktree } from "./worktree.ts";

export interface CloseChildrenResult {
	failed: Array<{ id: string; reason: string }>;
}

export interface StopOptions {
	/** 默认 false：worktree 里可能有未合并的改动，只有显式要求才删。 */
	removeWorktree?: boolean;
}

export interface StopResult {
	id: string;
	status: "cancelled";
	worktreeCleanup: WorktreeCleanup;
}

/** 真的要去删 worktree：显式要求、记录里还有 workspace、而且还没删过。 */
function removing(record: RunRecord, remove: boolean): boolean {
	return (
		remove &&
		record.worktree !== undefined &&
		record.worktreeCleanup !== "removed"
	);
}

/** 不删时的回报：已经删过、本来就没有、或上次删失败过。 */
function keptVerdict(record: RunRecord): WorktreeCleanup {
	if (record.worktreeCleanup === "removed") {
		return "removed";
	}
	if (record.worktree === undefined) {
		return "not_applicable";
	}
	return record.worktreeCleanup === "failed" ? "failed" : "kept";
}

function cancel(record: RunRecord): void {
	transition(record, "cancelled");
	record.generation += 1;
	wakeWatch(record);
}

export async function stop(
	state: RunState,
	id: string,
	options: StopOptions = {},
): Promise<StopResult> {
	const record = state.runs.get(id);
	if (record === undefined) {
		throw new ToolError("unknown_id", `no run named "${id}" in this session`);
	}
	const remove = removing(record, options.removeWorktree === true);
	if (record.status !== "cancelled") {
		cancel(record);
		await persist(state, record);
	}
	// 关闭失败时保留 pane 句柄，重复 stop 继续重试。删 worktree 时先保留 pane。
	if (!remove) await closePaneOf(state, record);
	// 删除 worktree 的路径在 reclaimWorktree 的 finally 里关闭 pane。
	const worktreeCleanup = remove
		? await reclaimWorktree(state, record)
		: keptVerdict(record);
	record.worktreeCleanup = worktreeCleanup;
	await persist(state, record);
	return { id, status: "cancelled", worktreeCleanup };
}

/** 父会话收尾：批量关掉所有还开着的子 pane。 */
export async function closeChildren(
	state: RunState,
): Promise<CloseChildrenResult> {
	// Wake all watchers before waiting for any slow pane. Failed closes keep
	// the handle for an explicit retry, just like stop(id).
	const open = [...state.runs.values()].filter(
		(record) => record.paneId !== undefined,
	);
	for (const record of open) cancel(record);
	const reasons = await Promise.all(
		open.map((record) => closePaneOf(state, record)),
	);
	const failed = open.flatMap(({ id }, i) => {
		const reason = reasons[i];
		return reason === undefined ? [] : [{ id, reason }];
	});
	return { failed };
}
