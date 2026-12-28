import { readChildResult } from "../protocol/index.ts";
import { errorText, paneGone } from "./errors.ts";
import { submitPending } from "./interrupt.ts";
import { reopenAndSubmit } from "./reopen.ts";
import { isActive, stalledMs } from "./rules.ts";
import { blockedRun, failRun, settleRun, stallRun } from "./settle.ts";
import type { RunRecord, RunState } from "./state.ts";
import type { Outcome } from "./watch.ts";

const EMPTY_RESULT_RETRY_MS = 300;
/** 子代理在等它自己的子代理：herdr 一直报 idle，长等会立即返回，只能隔一拍再看。 */
const WAITING_POLL_MS = 1_000;

/** 读盘期间状态可能被 steer / stop 改掉，TS 收窄不可信，统一走函数看。 */
function interrupted(record: RunRecord): boolean {
	return record.status === "interrupting";
}

/** 空结果宽限的起点、静默窗口的起点与已发出的提醒次数。 */
export interface Progress {
	emptySince?: number;
	silentSince?: number;
	stallWarnings?: number;
}

/** 一轮 wait 结束后的处置；返回 undefined 表示 watcher 收工。 */
export async function step(
	state: RunState,
	record: RunRecord,
	outcome: Outcome,
	progress: Progress,
	generation: number,
): Promise<Progress | undefined> {
	if (outcome.kind === "wake") {
		return {};
	}
	if (outcome.kind === "stall") {
		let silentSince = progress.silentSince;
		// 软提醒只发一条：不杀 pane、不改状态，下一轮循环重新挂 wait。
		if (record.status === "running") {
			const now = state.now();
			const warnings = (progress.stallWarnings ?? 0) + 1;
			const elapsed = silentSince === undefined ? 0 : now - silentSince;
			silentSince ??= now;
			await stallRun(
				state,
				record,
				stalledMs(state.stallWarnMs, warnings, elapsed),
			);
			return { silentSince, stallWarnings: warnings };
		}
		return { silentSince };
	}
	// 任何非超时结果都代表子代理有动静：下一个静默窗口重新计时。
	if (outcome.kind === "deadline") {
		const reason = `interrupt did not settle in ${state.interruptGraceMs}ms; reopened the pane`;
		await reopenAndSubmit(state, record, record.pendingSteer, reason);
		return {};
	}
	if (outcome.kind === "error") {
		if (interrupted(record)) {
			// 忙等期间 pane 或 agent 没了：留着排队消息重开续跑，别把用户要的转向判成 failed。
			const reason = `pane or agent went away while interrupting: ${errorText(outcome.error)}`;
			await reopenAndSubmit(state, record, record.pendingSteer, reason);
			return {};
		}
		// 只有明确消失的 pane 才清掉句柄，steer 续跑时会新建 pane；
		// 断连等不确定错误保留原 pane，避免误开重复会话。
		if (paneGone(outcome.error)) {
			record.paneId = undefined;
			await state.onPaneClosed?.(record);
		}
		await failRun(
			state,
			record,
			`pane or agent went away: ${errorText(outcome.error)}`,
		);
		return undefined;
	}
	if (interrupted(record)) {
		// esc 生效后 idle 落在打断分支：先吃掉半截回合的结果，再投递排队消息。
		await submitPending(state, record);
		return {};
	}
	if (outcome.status === "blocked") {
		await blockedRun(state, record);
		return undefined;
	}
	const result = await readChildResult(record.runDir);
	// 读盘是异步的：先确认这一轮没被 steer / stop / 重开抢走，再决定结算还是投递。
	if (
		state.stopped ||
		record.generation !== generation ||
		!isActive(record.status)
	) {
		return { emptySince: progress.emptySince };
	}
	if (interrupted(record) || record.pendingSteer !== undefined) {
		if (result !== undefined && result.seq > record.seq) {
			record.seq = result.seq;
		}
		await submitPending(state, record);
		return {};
	}
	if (result?.state === "waiting") {
		record.seq = Math.max(record.seq, result.seq);
		await state.delay(WAITING_POLL_MS);
		return {};
	}
	if (result === undefined || result.seq <= record.seq) {
		// prompt 刚发出时 agent 可能还是 idle：这属于旧状态，不算「没写结果」。给它一段窗口。
		const now = state.now();
		const emptySince = progress.emptySince ?? now;
		if (now - emptySince > state.emptyResultGraceMs) {
			await failRun(
				state,
				record,
				"the child settled without writing result.json",
			);
			return undefined;
		}
		await state.delay(EMPTY_RESULT_RETRY_MS);
		return { emptySince };
	}
	record.seq = result.seq;
	if (result.state === "error") {
		// 模型报错 / 限额 / 中止：保留 pane 供人接管，把分类交给主代理拍板。
		await failRun(
			state,
			record,
			errorText(result.errorMessage ?? "the child turn failed"),
			result.errorKind,
		);
		return undefined;
	}
	await settleRun(
		state,
		record,
		result.state === "needs_input" ? "needs_input" : "done",
		result,
	);
	return undefined;
}
