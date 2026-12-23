import { type AgentStatus, HerdrError } from "../herdr/index.ts";
import { errorText } from "./errors.ts";
import { isActive } from "./rules.ts";
import { failRun } from "./settle.ts";
import {
	type RunRecord,
	type RunState,
	superseded,
	type Wake,
} from "./state.ts";
import { type Progress, step } from "./turn.ts";

const SETTLED: AgentStatus[] = ["idle", "done", "blocked"];

export type Outcome =
	| { kind: "status"; status: AgentStatus }
	| { kind: "wake" }
	| { kind: "deadline" }
	| { kind: "stall" }
	| { kind: "error"; error: unknown };

/** herdr 的 agent.wait 在超时回普通错误 code: "timeout"，不是断连。 */
function isStallTimeout(error: unknown): boolean {
	return error instanceof HerdrError && error.code === "timeout";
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
			state
				.delay(remaining, controller.signal)
				.then((): Outcome => ({ kind: "deadline" })),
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

/** 同一个 record 只跑一个 watcher；续跑须等上次清理完毕。 */
export function watch(state: RunState, record: RunRecord): void {
	if (state.watchers.has(record)) return;
	const task = loop(state, record)
		.catch((error: unknown) =>
			state.onProblem(`${record.id}: ${errorText(error)}`),
		)
		.finally(() => state.watchers.delete(record));
	state.watchers.set(record, task);
}

async function loop(state: RunState, record: RunRecord): Promise<void> {
	let progress: Progress = {};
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
		// 每个回合动作（stall / 重开 / 投递 / 结算 / 失败）之前都先确认所有权。
		if (await superseded(state, record)) return;
		if (
			state.stopped ||
			record.generation !== generation ||
			!isActive(record.status)
		) {
			continue;
		}
		let next: Progress | undefined;
		try {
			next = await step(state, record, outcome, progress, generation);
		} catch (error) {
			// A corrupt result must not leave a running record with no watcher.
			if (
				state.stopped ||
				record.generation !== generation ||
				!isActive(record.status)
			)
				throw error;
			await failRun(
				state,
				record,
				`child settlement failed: ${errorText(error)}`,
			);
			return;
		}
		if (next === undefined) {
			return;
		}
		progress = next;
	}
}
