import { errorText, ToolError } from "./errors.ts";
import { closePaneOf } from "./pane.ts";
import {
	clearInterrupt,
	persist,
	type RunRecord,
	type RunState,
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
		record.status = "cancelled";
		record.pendingSteer = undefined;
		record.generation += 1;
		clearInterrupt(record);
		wakeWatch(record);
		// 要删 worktree 时 pane 留到删完之后关：关掉 workspace 最后一个 pane 会连 workspace 一起销毁。
		if (!remove) {
			await closePaneOf(state, record);
		}
		await persist(state, record);
	}
	// 删失败只如实回报：pane 由 reclaimWorktree 在 finally 里关，漏不掉。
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
	const failed: CloseChildrenResult["failed"] = [];
	for (const record of state.runs.values()) {
		const paneId = record.paneId;
		if (paneId === undefined) {
			continue;
		}
		record.paneId = undefined;
		record.status = "cancelled";
		record.generation += 1;
		clearInterrupt(record);
		wakeWatch(record);
		try {
			await state.client.closePane(paneId);
		} catch (error) {
			failed.push({ id: record.id, reason: errorText(error) });
		}
	}
	return { failed };
}
