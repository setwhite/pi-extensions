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
	slots?: number;
}

const AGENT_NAME_MAX = 32;
const NAME_TOKEN = 4;

/**
 * herdr 的 agent 名在整个 server 内唯一，而 id 只在父会话内唯一。
 * 取 runKey 随机串的前几位做后缀，两个父会话或不同层级可以同时用同一个 id。
 */
export function agentNameOf(record: { id: string; runKey: string }): string {
	const token = (record.runKey.split("-")[1] ?? "").slice(0, NAME_TOKEN);
	const base = record.id.slice(0, AGENT_NAME_MAX - NAME_TOKEN - 1);
	return `${base}-${token}`;
}

/** 已停止且不再持有 pane 或工作树：id 可以让给新任务。 */
export function reusable(record: RunRecord): boolean {
	return (
		record.status === "cancelled" &&
		record.paneId === undefined &&
		record.worktree === undefined
	);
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
		...(input.slots === undefined ? {} : { slots: input.slots }),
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
