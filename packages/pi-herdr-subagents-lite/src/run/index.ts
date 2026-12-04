import type { Envelope } from "../protocol/index.ts";
import { discardBatch } from "./batch.ts";
import { viewOf } from "./face.ts";
import { isActive } from "./rules.ts";
import { type Spawned, spawn } from "./spawn.ts";
import {
	type EnvelopeHandler,
	type RunRecord,
	type RunState,
	type RunView,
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

export interface RunServiceDeps {
	client: RunState["client"];
	/** 子进程命令由主壳注入；Core 不拼 pi 的 argv / env / kind。 */
	child: RunState["child"];
	runsDir: string;
	sessionsDir: string;
	maxConcurrent: number;
	excludeTools: string[];
	summaryMaxChars: number;
	aggregateWindowMs: number;
	interruptGraceMs: number;
	/** 0 表示关闭卡死软提醒。 */
	stallWarnMs: number;
	/** 调用方所在的 herdr workspace；缺省时新 tab 落在 herdr 当前的聚焦 workspace。 */
	workspaceId?: string;
	/** 子代理 settle 后仍未写 result.json 的容忍窗口；只有测试会调小。 */
	emptyResultGraceMs?: number;
	/** runKey 的短随机串来源；只有测试会注入固定序列。 */
	random?: () => number;
	/** 预置已有运行记录：CLI 先把 run.json 读成记录，再交给 watch 接管。 */
	initialRuns?: RunRecord[];
	/** 状态迁移后落盘；pi 扩展不传。 */
	onRecordChange?: RunState["onRecordChange"];
	/** 跨进程所有权校验；pi 扩展不传。 */
	isSuperseded?: RunState["isSuperseded"];
	onProblem: (message: string) => void;
}

export interface RunService {
	spawn(input: Parameters<typeof spawn>[1]): Promise<Spawned>;
	steer(id: string, message: string): Promise<SteerResult>;
	stop(id: string, options?: StopOptions): Promise<StopResult>;
	inspect(id?: string): RunView[];
	/** 对已装入且处于活跃态的记录直接启动 watch 循环；可选，旧调用方可不实现。 */
	watch?(id: string): void;
	onBatch(handler: EnvelopeHandler): void;
	shutdown(): void;
	closeChildren(): Promise<CloseChildrenResult>;
}

export function createRunService(deps: RunServiceDeps): RunService {
	const state: RunState = {
		...deps,
		emptyResultGraceMs: deps.emptyResultGraceMs ?? 30_000,
		runs: new Map<string, RunRecord>(),
		watchers: new Set<Promise<void>>(),
		stopped: false,
		onBatch: undefined,
		pending: [] as Envelope[],
		batchTimer: undefined,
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
		onBatch(handler) {
			state.onBatch = handler;
		},
		shutdown() {
			state.stopped = true;
			discardBatch(state);
			for (const record of state.runs.values()) {
				wakeWatch(record);
			}
		},
		closeChildren() {
			state.stopped = true;
			discardBatch(state);
			return closeChildren(state);
		},
	};
}

export type { ChildQuestion, Envelope } from "../protocol/index.ts";
export type { ChildCommand, ChildLaunch, ChildLaunchInput } from "./child.ts";
export { errorText, ToolError } from "./errors.ts";
export { spawnFace, steerFace, stopFace, viewFace } from "./face.ts";
export { pruneAgedDirs } from "./prune.ts";
export { buildEnvelope } from "./result.ts";
export { ID_PATTERN, isActive, type RunStatus } from "./rules.ts";
export type { Spawned } from "./spawn.ts";
export type {
	EnvelopeHandler,
	RunRecord,
	RunView,
	RunWorktree,
	WorktreeCleanup,
} from "./state.ts";
export type { SteerResult } from "./steer.ts";
export type { StopOptions, StopResult } from "./stop.ts";
