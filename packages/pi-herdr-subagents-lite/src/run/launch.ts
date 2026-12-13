import { type RunRecord, type RunState, transition } from "./state.ts";
import { reclaimWorktree } from "./worktree.ts";

/** 建 worktree 后，在该 workspace 里另开一个带 env 的 pane，关掉原来的空 shell。 */
export async function prepareWorktree(
	state: RunState,
	record: RunRecord,
): Promise<void> {
	const created = await state.client.createWorktree({
		cwd: record.cwd,
		label: record.id,
	});
	record.worktree = { workspaceId: created.workspaceId, path: created.path };
	const paneId = await state.client.splitPane({
		paneId: created.paneId,
		cwd: created.path,
		env: record.env,
	});
	record.paneId = paneId;
	await state.client.closePane(created.paneId);
}

/** spawn 半路失败：回滚 worktree 并关 pane、丢掉记录，别留半截 run 占槽。 */
export async function rollback(
	state: RunState,
	record: RunRecord,
): Promise<void> {
	transition(record, "cancelled");
	// 同 stop：删 worktree 必须排在关 pane 之前，否则 workspace 先被 herdr 收掉。
	await reclaimWorktree(state, record);
	state.runs.delete(record.id);
}
