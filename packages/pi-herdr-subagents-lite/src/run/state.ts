import type { HerdrClient } from "../herdr/index.ts";
import type {
	Envelope,
	RunStatus,
	WorktreeCleanup,
} from "../protocol/index.ts";
import type { ChildLaunch } from "./child.ts";
import { canTransition, occupiesSlot } from "./rules.ts";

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

export type EnvelopeHandler = (envelopes: Envelope[]) => void;

export interface RunDeps {
	/** Base directory of the owning Pi session, not necessarily process.cwd(). */
	cwd?: string;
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
	/** 结算先交给持久化入口，成功后才能清理 pane。 */
	stageSettlement?: (envelope: Envelope) => Promise<void>;
	/** 兜底清磁盘 checkout：workspace 已被 herdr 收掉时用它，实现见 run/worktree.ts。 */
	removeWorktreeDir?: (cwd: string, path: string) => Promise<void>;
	/** 状态迁移后的同步回调：CLI 用它把 record 落成 run.json。 */
	onRecordChange?: (record: RunRecord) => Promise<void> | void;
	/** 跨进程所有权校验：为真表示别的进程已接管，本进程让位退出。 */
	isSuperseded?: (record: RunRecord) => Promise<boolean>;
	now: () => number;
	/** runKey 的短随机串来源；只有测试会注入固定序列。 */
	random: () => number;
	delay: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export type { WorktreeCleanup };
export interface BatchState {
	aggregateWindowMs: number;
	stopped: boolean;
	onBatch: EnvelopeHandler | undefined;
	pending: Envelope[];
	batchTimer: ReturnType<typeof setTimeout> | undefined;
}

export interface RunState extends RunDeps, BatchState {
	runs: Map<string, RunRecord>;
	watchers: Map<RunRecord, Promise<void>>;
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

/** 别的进程是否已接管：没注入校验器时恒为 false（pi 扩展不跨进程）。 */
export async function superseded(
	state: RunState,
	record: RunRecord,
): Promise<boolean> {
	return (await state.isSuperseded?.(record)) === true;
}

/** 落盘闸门：写前再确认所有权；返回 false 表示没写，调用方别再发对应信封。 */
export async function persist(
	state: RunState,
	record: RunRecord,
): Promise<boolean> {
	if (await superseded(state, record)) {
		return false;
	}
	await state.onRecordChange?.(record);
	return true;
}

/** 状态图约束所有写入；离开打断态就不再持有旧消息和截止时间。 */
export function transition(record: RunRecord, status: RunStatus): void {
	if (record.status === status) return;
	if (!canTransition(record.status, status)) {
		throw new Error(
			`${record.id}: invalid transition ${record.status} -> ${status}`,
		);
	}
	record.status = status;
	if (status !== "interrupting") {
		record.interruptDeadline = undefined;
		record.pendingSteer = undefined;
	}
}
