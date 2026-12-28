import type { RunRecord } from "./state.ts";

/** 控制面读取的运行视图。含内部路径，投影到模型面由 fleet/view.ts 决定。 */
export interface RunView {
	id: string;
	runKey: string;
	status: RunRecord["status"];
	cwd: string;
	paneId?: string;
	sessionFile: string;
	runDir: string;
	worktree?: string;
}

/** 记录到控制面视图的唯一投影：要露字段先改这里。 */
export function viewOf(record: RunRecord): RunView {
	const view: RunView = {
		id: record.id,
		runKey: record.runKey,
		status: record.status,
		cwd: record.cwd,
		sessionFile: record.sessionFile,
		runDir: record.runDir,
	};
	if (record.paneId !== undefined) {
		view.paneId = record.paneId;
	}
	if (record.worktree !== undefined) {
		view.worktree = record.worktree.path;
	}
	return view;
}
