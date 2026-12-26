import { readChildResult } from "../protocol/index.ts";
import { errorText, type ToolError } from "./errors.ts";
import { promptWhenReady } from "./pane.ts";
import { reopenAndSubmit } from "./reopen.ts";
import {
	persist,
	type RunRecord,
	type RunState,
	superseded,
	targetOf,
	transition,
	wakeWatch,
} from "./state.ts";

/** 运行中 steer：进入 interrupting，由 watch 单循环等 idle、超时重开与投递。 */
export async function armInterrupt(
	state: RunState,
	record: RunRecord,
	message: string,
): Promise<void> {
	record.pendingSteer = message;
	transition(record, "interrupting");
	record.interruptDeadline ??= state.now() + state.interruptGraceMs;
	wakeWatch(record);
	const generation = record.generation;
	if (!(await agentBusy(state, record))) {
		return;
	}
	// 查状态期间 watch 可能已经把消息投递掉了、或 stop / 重开抢先：别再补一刀 esc 打断新回合。
	if (
		state.stopped ||
		record.generation !== generation ||
		record.status !== "interrupting"
	) {
		return;
	}
	try {
		await state.client.sendKeys(targetOf(record), ["esc"]);
	} catch (error) {
		state.onProblem(`${record.id}: esc failed: ${errorText(error)}`);
	}
}

/** 先看真实状态：已经 idle / done 的子代理不用 esc，排队等 watch 直接投递。 */
async function agentBusy(state: RunState, record: RunRecord): Promise<boolean> {
	const target = record.paneId;
	if (target === undefined) {
		return false;
	}
	try {
		const agent = await state.client.getAgent(target);
		return agent.status !== "idle" && agent.status !== "done";
	} catch (error) {
		state.onProblem(
			`${record.id}: agent status unavailable: ${errorText(error)}`,
		);
		return false; // Never send blind keystrokes to a pane whose owner is unknown.
	}
}

/** 收到 idle 确认打断生效后，投递排队的最新一条消息。 */
export async function submitPending(
	state: RunState,
	record: RunRecord,
): Promise<void> {
	if (record.status !== "interrupting") {
		return;
	}
	// 先校验所有权，再递增代次：先加一就等于撞平接管进程的代次，校验会失效。
	if (
		(await superseded(state, record)) ||
		record.status !== "interrupting" ||
		state.stopped
	) {
		return;
	}
	const message = record.pendingSteer;
	transition(record, "running");
	record.generation += 1;
	// 代次先落盘：别的等待进程据此让位，接管权跟着投递一起交接。
	if (!(await persist(state, record))) {
		return;
	}
	const generation = record.generation;
	// 等就绪期间 stop / 重开 / 新 steer 都可能抢先：每拍都要能退出，不能空等 30 秒预算。
	const stale = (): boolean =>
		record.generation !== generation ||
		record.status !== "running" ||
		state.stopped;
	// 被打断的半截回合也会写 result.json；先吃掉它的 seq，下一条消息的结算才不会被旧内容冒充。
	const interruptedTurn = await readChildResult(record.runDir);
	if (interruptedTurn !== undefined && interruptedTurn.seq > record.seq) {
		record.seq = interruptedTurn.seq;
	}
	if (message === undefined) {
		return;
	}
	if (record.generation !== generation || record.pendingSteer !== undefined) {
		// 读盘间隙被 stop 或新的 steer 抢先：最新一条留给 watch 投递。
		return;
	}
	// 读 result.json 是异步的：动手发 prompt 前再确认一次所有权。
	if (await superseded(state, record)) {
		return;
	}
	let unconfirmed: ToolError | undefined;
	try {
		unconfirmed = await promptWhenReady(
			state,
			targetOf(record),
			message,
			stale,
		);
	} catch (error) {
		if (stale() || record.pendingSteer !== undefined) {
			return; // stop 或新的 steer 抢先：交给对应的那条路径，别为旧消息重开 pane。
		}
		await reopenAndSubmit(
			state,
			record,
			message,
			`steer prompt failed: ${errorText(error)}`,
		);
		return;
	}
	if (stale()) return;
	if (unconfirmed) state.onProblem(`${record.id}: ${unconfirmed.message}`);
	await persist(state, record);
}
