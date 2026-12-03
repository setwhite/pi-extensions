import { childArgs } from "./args.ts";
import { runDirOf, runKeyOf, sessionDirOf, sessionFileOf } from "./paths.ts";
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
	const sessionFile = sessionFileOf(sessionDirOf(state.sessionsDir, runKey));
	const args = childArgs({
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
		runDir: runDirOf(state.runsDir, runKey),
		cwd: input.cwd,
		args,
		worktree: undefined,
		seq: 0,
		pendingSteer: undefined,
		interruptDeadline: undefined,
		wake: undefined,
		generation: 0,
	};
}
