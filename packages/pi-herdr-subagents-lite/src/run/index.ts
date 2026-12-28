import { type RunView, viewOf } from "./face.ts";
import { isActive } from "./rules.ts";
import { type Spawned, spawn } from "./spawn.ts";
import {
	type RunDeps,
	type RunRecord,
	type RunState,
	wakeWatch,
} from "./state.ts";
import { type SteerResult, steer } from "./steer.ts";
import {
	type CloseChildrenResult,
	closeChildren,
	type StopOptions,
	type StopResult,
	stop,
} from "./stop.ts";
import { watch } from "./watch.ts";

/** 装配面：RunDeps 除时钟与随机源之外全部必填，另外三个可选入口留给 CLI 与测试。 */
export interface RunServiceDeps
	extends Omit<RunDeps, "emptyResultGraceMs" | "now" | "random" | "delay"> {
	/** 子代理 settle 后仍未写 result.json 的容忍窗口；只有测试会调小。 */
	emptyResultGraceMs?: number;
	/** runKey 的短随机串来源；只有测试会注入固定序列。 */
	random?: () => number;
	/** 预置已有运行记录：CLI 先把 run.json 读成记录，再交给 watch 接管。 */
	initialRuns?: RunRecord[];
}

export interface RunService {
	spawn(input: Parameters<typeof spawn>[1]): Promise<Spawned>;
	steer(id: string, message: string): Promise<SteerResult>;
	stop(id: string, options?: StopOptions): Promise<StopResult>;
	inspect(id?: string): RunView[];
	/** 对已装入且处于活跃态的记录直接启动 watch 循环。 */
	watch(id: string): void;
	shutdown(): void;
	closeChildren(): Promise<CloseChildrenResult>;
}

export function createRunService(deps: RunServiceDeps): RunService {
	const state: RunState = {
		...deps,
		emptyResultGraceMs: deps.emptyResultGraceMs ?? 30_000,
		runs: new Map<string, RunRecord>(),
		watchers: new Map(),
		stopped: false,
		now: Date.now,
		random: deps.random ?? Math.random,
		delay: (ms: number, signal?: AbortSignal) =>
			new Promise<void>((resolve) => {
				if (signal?.aborted === true) {
					resolve();
					return;
				}
				const finish = (): void => {
					clearTimeout(timer);
					signal?.removeEventListener("abort", finish);
					resolve();
				};
				// 不能 unref：短命 CLI 两拍之间没有别的句柄，循环归零会直接退出进程。
				const timer = setTimeout(finish, ms);
				signal?.addEventListener("abort", finish, { once: true });
			}),
	};
	for (const record of deps.initialRuns ?? []) {
		state.runs.set(record.id, record);
	}

	return {
		spawn: (input) => spawn(state, input),
		steer: (id, message) => steer(state, id, message),
		stop: (id, options) => stop(state, id, options),
		watch(id) {
			const record = state.runs.get(id);
			if (record === undefined || !isActive(record.status)) {
				return;
			}
			watch(state, record);
		},
		inspect(id) {
			if (id === undefined) {
				return [...state.runs.values()].map(viewOf);
			}
			const record = state.runs.get(id);
			if (record === undefined) {
				return [];
			}
			return [viewOf(record)];
		},
		shutdown() {
			state.stopped = true;
			for (const record of state.runs.values()) {
				wakeWatch(record);
			}
		},
		closeChildren() {
			state.stopped = true;
			return closeChildren(state);
		},
	};
}

export type { ChildQuestion, Envelope } from "../protocol/index.ts";
export type { ChildCommand, ChildLaunch, ChildLaunchInput } from "./child.ts";
export { assertNewId, errorText, ToolError } from "./errors.ts";
export type { RunView } from "./face.ts";
export { metaOf, recordOf } from "./meta.ts";
export { pruneAgedDirs } from "./prune.ts";
export { buildEnvelope } from "./result.ts";
export { ID_PATTERN, isActive, type RunStatus } from "./rules.ts";
export type { Spawned, SpawnInput } from "./spawn.ts";
export type {
	RunRecord,
	RunWorktree,
	WorktreeCleanup,
} from "./state.ts";
export type { SteerResult } from "./steer.ts";
export type { StopOptions, StopResult } from "./stop.ts";
