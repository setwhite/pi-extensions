import { errorText } from "./errors.ts";
import { closePaneOf } from "./pane.ts";
import type { RunRecord, RunState } from "./state.ts";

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

/** spawn 半路失败：关 pane、回滚 worktree、丢掉记录，别留半截 run 占槽。 */
export async function rollback(
	state: RunState,
	record: RunRecord,
): Promise<void> {
	record.status = "cancelled";
	await closePaneOf(state, record);
	if (record.worktree !== undefined) {
		const workspaceId = record.worktree.workspaceId;
		record.worktree = undefined;
		try {
			await state.client.removeWorktree(workspaceId);
		} catch (error) {
			state.onProblem(
				`${record.id}: worktree rollback failed: ${errorText(error)}`,
			);
		}
	}
	state.runs.delete(record.id);
}
