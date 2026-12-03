import { type AgentStatus, HerdrError } from "../herdr/index.ts";
import { readChildResult } from "../protocol/index.ts";
import { errorText } from "./errors.ts";
import { reopenAndSubmit, submitPending } from "./interrupt.ts";
import { isActive } from "./rules.ts";
import { blockedRun, failRun, settleRun, stallRun } from "./settle.ts";
import type { RunRecord, RunState, Wake } from "./state.ts";

const SETTLED: AgentStatus[] = ["idle", "done", "blocked"];
const EMPTY_RESULT_RETRY_MS = 300;

type Outcome =
	| { kind: "status"; status: AgentStatus }
	| { kind: "wake" }
	| { kind: "deadline" }
	| { kind: "stall" }
	| { kind: "error"; error: unknown };

/** herdr 的 agent.wait 在超时回普通错误 code: "timeout"，不是断连。 */
function isStallTimeout(error: unknown): boolean {
	return error instanceof HerdrError && error.code === "timeout";
}

function interrupted(record: RunRecord): boolean {
	return record.status === "interrupting";
}

function createWake(): Wake {
	let resolve: () => void = () => undefined;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

/**
 * 等一轮 agent 状态。steer 的唤醒与打断截止时刻都能提前结束这一轮：
 * 否则 watcher 会卡在上一轮无超时的 waitAgent 里，看不到刚设的截止时刻。
 */
async function waitTurn(
	state: RunState,
	record: RunRecord,
	target: string,
): Promise<Outcome> {
	const wake = createWake();
	record.wake = wake;
	const controller = new AbortController();
	const timeoutMs = state.stallWarnMs > 0 ? state.stallWarnMs : undefined;
	const wait = state.client.waitAgent(
		target,
		SETTLED,
		timeoutMs,
		controller.signal,
	);
	const racers: Array<Promise<Outcome>> = [
		wait.then(
			(status): Outcome => ({ kind: "status", status }),
			(error): Outcome =>
				isStallTimeout(error) ? { kind: "stall" } : { kind: "error", error },
		),
		wake.promise.then((): Outcome => ({ kind: "wake" })),
	];
	if (record.interruptDeadline !== undefined) {
		const remaining = Math.max(0, record.interruptDeadline - state.now());
		racers.push(
			state.delay(remaining).then((): Outcome => ({ kind: "deadline" })),
		);
	}
	try {
		return await Promise.race(racers);
	} finally {
		if (record.wake === wake) {
			record.wake = undefined;
		}
		// 被 wake / deadline 抢先时立刻掐掉长等：abort 销毁在途 socket，别把它挂到超时。
		controller.abort();
	}
}

/** 一个 run 同时只跑一个 watcher：pane 变更、超时重开与结算都在这一个循环里发生。 */
export function watch(state: RunState, record: RunRecord): void {
	const task = loop(state, record);
	state.watchers.add(task);
	const done = () => state.watchers.delete(task);
	task.then(done, done);
}

async function loop(state: RunState, record: RunRecord): Promise<void> {
	let emptySince: number | undefined;
	// 第一次提醒从 stallWarnMs 起算；之后每个窗口累加，直到子代理有新动静。
	let silentSince: number | undefined;
	while (isActive(record.status) && !state.stopped) {
		const generation = record.generation;
		const target = record.paneId;
		if (target === undefined) {
			return;
		}
		const outcome = await waitTurn(state, record, target);
		if (record.generation !== generation || !isActive(record.status)) {
			continue;
		}
		if (outcome.kind === "wake") {
			silentSince = undefined;
			continue;
		}
		if (outcome.kind === "stall") {
			// 软提醒只发一条：不杀 pane、不改状态，下一轮循环重新挂 wait。
			if (record.status === "running") {
				const now = state.now();
				const silentMs =
					silentSince === undefined
						? state.stallWarnMs
						: state.stallWarnMs + Math.max(0, now - silentSince);
				silentSince ??= now;
				stallRun(state, record, silentMs);
			}
			emptySince = undefined;
			continue;
		}
		// 任何非超时结果都代表子代理有动静：下一个静默窗口重新计时。
		silentSince = undefined;
		if (outcome.kind === "deadline") {
			const reason = `interrupt did not settle in ${state.interruptGraceMs}ms; reopened the pane`;
			await reopenAndSubmit(state, record, record.pendingSteer, reason);
			emptySince = undefined;
			continue;
		}
		if (outcome.kind === "error") {
			if (interrupted(record)) {
				// 忙等期间 pane 或 agent 没了：留着排队消息重开续跑，别把用户要的转向判成 failed。
				const reason = `pane or agent went away while interrupting: ${errorText(outcome.error)}`;
				await reopenAndSubmit(state, record, record.pendingSteer, reason);
				emptySince = undefined;
				continue;
			}
			await failRun(
				state,
				record,
				`pane or agent went away: ${errorText(outcome.error)}`,
			);
			return;
		}
		if (interrupted(record)) {
			// esc 生效后 idle 落在打断分支：先吃掉半截回合的结果，再投递排队消息。
			await submitPending(state, record);
			emptySince = undefined;
			continue;
		}
		if (outcome.status === "blocked") {
			blockedRun(state, record);
			return;
		}
		const result = await readChildResult(record.runDir);
		// 读盘是异步的：先确认这一轮没被 steer / stop / 重开抢走，再决定结算还是投递。
		if (record.generation !== generation || !isActive(record.status)) {
			continue;
		}
		if (interrupted(record) || record.pendingSteer !== undefined) {
			if (result !== undefined && result.seq > record.seq) {
				record.seq = result.seq;
			}
			await submitPending(state, record);
			emptySince = undefined;
			continue;
		}
		if (result === undefined || result.seq <= record.seq) {
			// prompt 刚发出时 agent 可能还是 idle：这属于旧状态，不算「没写结果」。给它一段窗口。
			const now = state.now();
			emptySince ??= now;
			if (now - emptySince > state.emptyResultGraceMs) {
				await failRun(
					state,
					record,
					"the child settled without writing result.json",
				);
				return;
			}
			await state.delay(EMPTY_RESULT_RETRY_MS);
			continue;
		}
		emptySince = undefined;
		record.seq = result.seq;
		if (result.state === "error") {
			// 模型报错 / 限额 / 中止：保留 pane 供人接管，把分类交给主代理拍板。
			await failRun(
				state,
				record,
				errorText(result.errorMessage ?? "the child turn failed"),
				result.errorKind,
			);
			return;
		}
		await settleRun(
			state,
			record,
			result.state === "needs_input" ? "needs_input" : "done",
			result,
		);
		return;
	}
}
