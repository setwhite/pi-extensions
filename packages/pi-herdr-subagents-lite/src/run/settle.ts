import type { ChildResult, Envelope, ErrorKind } from "../protocol/index.ts";
import { enqueue } from "./batch.ts";
import { errorText } from "./errors.ts";
import { closePaneOf } from "./pane.ts";
import {
	buildEnvelope,
	buildErrorEnvelope,
	buildStallEnvelope,
} from "./result.ts";
import type { RunStatus } from "./rules.ts";
import {
	persist,
	type RunRecord,
	type RunState,
	superseded,
	transition,
} from "./state.ts";

export type SettleStatus = Extract<RunStatus, "done" | "needs_input">;

/** Pi 当场登记写入，避免收尾漏等。CLI 关 pane 后保存最终句柄，再唤醒等待者。 */
async function publish(
	state: RunState,
	record: RunRecord,
	envelope: Envelope,
): Promise<void> {
	if (state.stopped) return;
	if (state.isSuperseded && (await superseded(state, record))) return;
	if (state.stageSettlement) await state.stageSettlement(envelope);
	if (
		envelope.status === "done" &&
		record.status === "done" &&
		!state.stopped
	) {
		await closePaneOf(state, record);
	}
	if (!(await persist(state, record))) return;
	if (state.onBatch) enqueue(state, envelope);
}

export async function settleRun(
	state: RunState,
	record: RunRecord,
	status: SettleStatus,
	result: ChildResult,
): Promise<void> {
	transition(record, status);
	const envelope = buildEnvelope(record, result, state.summaryMaxChars);
	await publish(state, record, envelope);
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
	transition(record, "failed");
	state.onProblem(`${record.id}: ${message}`);
	await publish(state, record, buildErrorEnvelope(record, message, errorKind));
}

/** 达到 stallWarnMs 的软提醒：不动状态、不关 pane，子代理稍后完成仍正常结算。 */
export async function stallRun(
	state: RunState,
	record: RunRecord,
	silentMs: number,
): Promise<void> {
	if (state.stopped) return;
	const envelope = buildStallEnvelope(record, silentMs);
	if (state.stageSettlement) {
		// 提醒写失败也不能终止运行中的 watcher。
		await state.stageSettlement(envelope).catch((error: unknown) => {
			state.onProblem(`${record.id}: ${errorText(error)}`);
		});
	} else enqueue(state, envelope);
}

/** 子 pane 卡在审批或提问界面：不盲发按键，直接上报，等人去那个 pane 处理。 */
export async function blockedRun(
	state: RunState,
	record: RunRecord,
): Promise<void> {
	transition(record, "needs_input");
	const envelope = buildEnvelope(record, undefined, state.summaryMaxChars);
	envelope.summary =
		"the child is blocked in its pane; answer it there, then steer it again";
	await publish(state, record, envelope);
}
