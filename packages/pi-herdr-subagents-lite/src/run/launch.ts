import { closePaneOf } from "./pane.ts";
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

/** 只回收未投递的工作树。投递后可能已经有改动，保留句柄供用户显式清理。 */
export async function rollback(
	state: RunState,
	record: RunRecord,
	prompted: boolean,
): Promise<void> {
	transition(record, "cancelled");
	if (prompted) await closePaneOf(state, record);
	else await reclaimWorktree(state, record);
	if (!record.worktree && !record.paneId) state.runs.delete(record.id);
}
