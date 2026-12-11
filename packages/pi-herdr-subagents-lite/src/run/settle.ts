import type { ChildResult, ErrorKind } from "../protocol/index.ts";
import { enqueue } from "./batch.ts";
import { closePaneOf } from "./pane.ts";
import {
	buildEnvelope,
	buildErrorEnvelope,
	buildStallEnvelope,
} from "./result.ts";
import type { RunStatus } from "./rules.ts";
import {
	clearInterrupt,
	persist,
	type RunRecord,
	type RunState,
	superseded,
} from "./state.ts";

export type SettleStatus = Extract<RunStatus, "done" | "needs_input">;

export async function settleRun(
	state: RunState,
	record: RunRecord,
	status: SettleStatus,
	result: ChildResult,
): Promise<void> {
	record.status = status;
	clearInterrupt(record);
	// 先按当前状态拍下信封：关 pane 是异步的，期间 steer 可能已把状态改成 running。
	const envelope = buildEnvelope(record, result, state.summaryMaxChars);
	// 读结果到关 pane 之间可能已被接管：别替新进程关 pane、写盘、发假信封。
	if (await superseded(state, record)) {
		return;
	}
	if (status === "done") {
		await closePaneOf(state, record);
	}
	// CLI 配置了 run.json 写入回调，先保存终态再发信封；Pi 侧结算由 outbox 保存。
	if (!(await persist(state, record))) {
		return;
	}
	enqueue(state, envelope);
}

export async function failRun(
	state: RunState,
	record: RunRecord,
	message: string,
	errorKind?: ErrorKind,
): Promise<void> {
	if (record.status === "cancelled") {
		return;
	}
	record.status = "failed";
	clearInterrupt(record);
	state.onProblem(`${record.id}: ${message}`);
	const envelope = buildErrorEnvelope(record, message, errorKind);
	if (!(await persist(state, record))) {
		return;
	}
	enqueue(state, envelope);
}

/** 达到 stallWarnMs 的软提醒：不动状态、不关 pane，子代理稍后完成仍正常结算。 */
export function stallRun(
	state: RunState,
	record: RunRecord,
	silentMs: number,
): void {
	enqueue(state, buildStallEnvelope(record, silentMs));
}

/** 子 pane 卡在审批或提问界面：不盲发按键，直接上报，等人去那个 pane 处理。 */
export async function blockedRun(
	state: RunState,
	record: RunRecord,
): Promise<void> {
	record.status = "needs_input";
	clearInterrupt(record);
	const envelope = buildEnvelope(record, undefined, state.summaryMaxChars);
	envelope.summary =
		"the child is blocked in its pane; answer it there, then steer it again";
	if (!(await persist(state, record))) {
		return;
	}
	enqueue(state, envelope);
}
