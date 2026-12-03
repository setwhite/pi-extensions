import type { HerdrClient } from "../herdr/index.ts";
import type { Envelope, RunStatus } from "../protocol/index.ts";
import type { ChildLaunch } from "./child.ts";
import { occupiesSlot } from "./rules.ts";

export type WorktreeCleanup = "removed" | "kept" | "failed" | "not_applicable";

export interface RunWorktree {
	workspaceId: string;
	path: string;
}

/** 一次可被叫醒的长等：watch 每轮新建，steer / stop 唤醒它把控制权交回循环头。 */
export interface Wake {
	promise: Promise<void>;
	resolve: () => void;
}

export interface RunRecord {
	id: string;
	/** 唯一目录名：runs/<runKey> 与 sessions/<runKey> 都按它拼。 */
	runKey: string;
	status: RunStatus;
	paneId: string | undefined;
	sessionFile: string;
	runDir: string;
	cwd: string;
	/** 重开 pane 时复用同一套子进程启动说明。 */
	args: string[];
	env: Record<string, string>;
	kind: string;
	worktree: RunWorktree | undefined;
	/** stop(removeWorktree) 的结果；重开 pane 不会改它。 */
	worktreeCleanup: WorktreeCleanup | undefined;
	/** 已消费的 result.json 序号，防读到上一回合的数据。 */
	seq: number;
	pendingSteer: string | undefined;
	/** 进入 interrupting 的绝对截止时刻；只有 watch 读它并负责超时重开。 */
	interruptDeadline: number | undefined;
	wake: Wake | undefined;
	/** 每次重开 pane 或重新提问都加一，旧的长等结果据此作废。 */
	generation: number;
}

/** 控制面按需读取的运行视图；投影到模型面由 face.ts 决定。 */
export interface RunView {
	id: string;
	runKey: string;
	status: RunStatus;
	cwd: string;
	paneId?: string;
	sessionFile: string;
	runDir: string;
	worktree?: string;
}

export type EnvelopeHandler = (envelopes: Envelope[]) => void;

export interface RunDeps {
	client: HerdrClient;
	/** 子进程命令由主壳注入：Core 不拼 pi 的 argv / env / kind。 */
	child: ChildLaunch;
	runsDir: string;
	sessionsDir: string;
	maxConcurrent: number;
	excludeTools: string[];
	summaryMaxChars: number;
	aggregateWindowMs: number;
	emptyResultGraceMs: number;
	interruptGraceMs: number;
	/** 0 表示关闭卡死软提醒。 */
	stallWarnMs: number;
	/** 调用方所在的 herdr workspace；不在 herdr 里时为空，交给 herdr 自己挑。 */
	workspaceId?: string;
	onProblem: (message: string) => void;
	now: () => number;
	/** runKey 的短随机串来源；只有测试会注入固定序列。 */
	random: () => number;
	delay: (ms: number) => Promise<void>;
}

/** 合并投递窗口只碰这几个字段：batch.ts 的窄依赖，也方便单测直接构造。 */
export interface BatchState {
	aggregateWindowMs: number;
	stopped: boolean;
	onBatch: EnvelopeHandler | undefined;
	pending: Envelope[];
	batchTimer: ReturnType<typeof setTimeout> | undefined;
}

export interface RunState extends RunDeps, BatchState {
	runs: Map<string, RunRecord>;
	watchers: Set<Promise<void>>;
}

export function slottedCount(runs: Iterable<RunRecord>): number {
	let count = 0;
	for (const record of runs) {
		if (occupiesSlot(record.status)) {
			count += 1;
		}
	}
	return count;
}

export function targetOf(record: RunRecord): string {
	if (record.paneId === undefined) {
		throw new Error(`${record.id}: no pane`);
	}
	return record.paneId;
}

export function wakeWatch(record: RunRecord): void {
	record.wake?.resolve();
}

/** 离开 interrupting 时清掉截止时刻：兜底只由 watch 单循环执行。 */
export function clearInterrupt(record: RunRecord): void {
	record.interruptDeadline = undefined;
}
