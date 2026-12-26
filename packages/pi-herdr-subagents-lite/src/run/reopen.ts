import { errorText } from "./errors.ts";
import { closePaneOf, ensurePane, promptWhenReady } from "./pane.ts";
import { failRun } from "./settle.ts";
import {
	persist,
	type RunRecord,
	type RunState,
	superseded,
	targetOf,
	transition,
} from "./state.ts";

/** 原地投递失败或打断超时：关旧 pane、按原 session 重开，再投一次；仍失败才判 failed。 */
export async function reopenAndSubmit(
	state: RunState,
	record: RunRecord,
	message: string | undefined,
	reason: string,
): Promise<void> {
	// 先校验，再递增代次和动 pane：撞平代次后再查就查不出接管了。
	if (
		(await superseded(state, record)) ||
		state.stopped ||
		record.status === "cancelled"
	) {
		return;
	}
	state.onProblem(`${record.id}: ${reason}`);
	if (record.pendingSteer === message) {
		record.pendingSteer = undefined;
	}
	record.interruptDeadline = undefined;
	record.generation += 1;
	const generation = record.generation;
	const stale = (): boolean =>
		record.generation !== generation ||
		record.status === "cancelled" ||
		state.stopped;
	const closeError = await closePaneOf(state, record);
	if (stale()) return;
	if (closeError !== undefined) {
		await failRun(
			state,
			record,
			`cannot safely reopen the pane: ${closeError}`,
		);
		return;
	}
	try {
		await ensurePane(state, record, stale);
		if (stale()) {
			// stop / closeChildren 在重开期间抢先：新 pane 不能留在侧边栏。
			await closePaneOf(state, record);
			return;
		}
		if ((await superseded(state, record)) || stale()) {
			// 接管进程会自己重开：别把刚开的新 pane 留给它，也别替它发 prompt。
			await closePaneOf(state, record);
			return;
		}
		if (record.pendingSteer !== undefined) {
			// 重开期间又来了 steer：watch 等下一次 idle 投递最新一条。
			transition(record, "interrupting");
			record.interruptDeadline = state.now() + state.interruptGraceMs;
			await persist(state, record);
			return;
		}
		transition(record, "running");
		if (message !== undefined) {
			const unconfirmed = await promptWhenReady(
				state,
				targetOf(record),
				message,
				stale,
			);
			if (stale()) return;
			if (unconfirmed) state.onProblem(`${record.id}: ${unconfirmed.message}`);
		}
		if (!(await persist(state, record))) {
			return;
		}
	} catch (error) {
		if (stale()) return;
		await failRun(state, record, `${reason}: ${errorText(error)}`);
	}
}
