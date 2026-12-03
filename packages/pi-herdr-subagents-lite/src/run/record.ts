import {
	runDirOf,
	runKeyOf,
	sessionDirOf,
	sessionFileOf,
} from "../protocol/index.ts";
import type { RunRecord, RunState } from "./state.ts";

export interface NewRunInput {
	id: string;
	cwd: string;
	tools?: string[];
	skills?: string[];
	model?: string;
	thinking?: string;
}

/**
 * 一次 spawn 一条记录，目录名由 runKey 决定。
 * 同名 id 在另一个父会话或并行 spawn 里拿到不同 runKey，就再也读不到上一轮的 result.json。
 */
export function buildRecord(state: RunState, input: NewRunInput): RunRecord {
	const runKey = runKeyOf({
		id: input.id,
		now: state.now(),
		random: state.random,
	});
	const runDir = runDirOf(state.runsDir, runKey);
	const sessionFile = sessionFileOf(sessionDirOf(state.sessionsDir, runKey));
	const command = state.child.command({
		id: input.id,
		runDir,
		sessionFile,
		excludeTools: state.excludeTools,
		...(input.tools === undefined ? {} : { tools: input.tools }),
		...(input.skills === undefined ? {} : { skills: input.skills }),
		...(input.model === undefined ? {} : { model: input.model }),
		...(input.thinking === undefined ? {} : { thinking: input.thinking }),
	});
	return {
		id: input.id,
		runKey,
		status: "starting",
		paneId: undefined,
		sessionFile,
		runDir,
		cwd: input.cwd,
		args: command.args,
		env: command.env,
		kind: command.kind,
		worktree: undefined,
		worktreeCleanup: undefined,
		seq: 0,
		pendingSteer: undefined,
		interruptDeadline: undefined,
		wake: undefined,
		generation: 0,
	};
}
