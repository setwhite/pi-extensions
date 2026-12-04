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

/** pane 先关，再删 worktree；删失败只如实回报，不回滚已关的 pane。 */
async function cleanupWorktree(
	state: RunState,
	record: RunRecord,
	remove: boolean,
): Promise<WorktreeCleanup> {
	if (record.worktreeCleanup === "removed") {
		return "removed";
	}
	if (record.worktree === undefined) {
		return "not_applicable";
	}
	if (!remove) {
		return record.worktreeCleanup === "failed" ? "failed" : "kept";
	}
	try {
		await state.client.removeWorktree(record.worktree.workspaceId);
		record.worktree = undefined;
		return "removed";
	} catch (error) {
		state.onProblem(
			`${record.id}: worktree cleanup failed: ${errorText(error)}`,
		);
		return "failed";
	}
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
	if (record.status !== "cancelled") {
		record.status = "cancelled";
		record.pendingSteer = undefined;
		record.generation += 1;
		clearInterrupt(record);
		wakeWatch(record);
		await closePaneOf(state, record);
		await persist(state, record);
	}
	const worktreeCleanup = await cleanupWorktree(
		state,
		record,
		options.removeWorktree === true,
	);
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
