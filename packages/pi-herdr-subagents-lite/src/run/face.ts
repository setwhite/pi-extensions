import type { Spawned } from "./spawn.ts";
import type { RunRecord } from "./state.ts";
import type { SteerResult } from "./steer.ts";
import type { StopResult } from "./stop.ts";

/** 控制面按需读取的运行视图；投影到模型面由 face.ts 决定。 */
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

/** 白名单投影：服务层新增字段默认不进模型面，要露必须先改这里。 */
function pick<T extends object, K extends keyof T>(
	value: T,
	keys: readonly K[],
): Pick<T, K> {
	const picked = {} as Pick<T, K>;
	for (const key of keys) {
		if (value[key] !== undefined) {
			picked[key] = value[key];
		}
	}
	return picked;
}

export function spawnFace(spawned: Spawned) {
	return pick(spawned, ["id", "status", "worktree"] as const);
}

export function viewFace(view: RunView) {
	return pick(view, ["id", "status", "cwd", "worktree"] as const);
}

export function steerFace(result: SteerResult) {
	return pick(result, ["id", "status"] as const);
}

export function stopFace(result: StopResult) {
	return pick(result, ["id", "status", "worktreeCleanup"] as const);
}
