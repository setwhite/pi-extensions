import { clearChildQuestions } from "../protocol/index.ts";
import { errorText, ToolError } from "./errors.ts";
import { armInterrupt } from "./interrupt.ts";
import { closePaneOf, ensurePane, promptWhenReady } from "./pane.ts";
import type { RunStatus } from "./rules.ts";
import {
	clearInterrupt,
	persist,
	type RunState,
	slottedCount,
	targetOf,
} from "./state.ts";
import { watch } from "./watch.ts";

export interface SteerResult {
	id: string;
	status: RunStatus;
}

export async function steer(
	state: RunState,
	id: string,
	message: string,
): Promise<SteerResult> {
	const record = state.runs.get(id);
	if (record === undefined) {
		throw new ToolError("unknown_id", `no run named "${id}" in this session`);
	}
	if (record.status === "starting") {
		throw new ToolError(
			"not_ready",
			`"${id}" is still starting; retry in a moment`,
		);
	}
	if (record.status === "cancelled") {
		throw new ToolError(
			"cancelled",
			`"${id}" was stopped; spawn a new run instead`,
		);
	}
	if (record.status === "running") {
		await armInterrupt(state, record, message);
		await persist(state, record);
		return { id, status: "interrupting" };
	}
	if (record.status === "interrupting") {
		// 只保留最新一条，等 idle 后投递。
		record.pendingSteer = message;
		// 已有的长等已经带着截止时刻，只换消息，不重开等待。
		record.interruptDeadline ??= state.now() + state.interruptGraceMs;
		await persist(state, record);
		return { id, status: "interrupting" };
	}
	if (slottedCount(state.runs.values()) >= state.maxConcurrent) {
		throw new ToolError(
			"max_concurrent",
			`${state.maxConcurrent} runs are already active; stop one first`,
		);
	}
	// 续跑要清待答、开 pane、等就绪、投递：第一个 await 之前就占槽并记下代次。
	record.status = "starting";
	record.pendingSteer = undefined;
	clearInterrupt(record);
	record.generation += 1;
	const generation = record.generation;
	const stale = (): boolean =>
		record.generation !== generation || state.stopped;
	const abandon = async (): Promise<SteerResult> => {
		await closePaneOf(state, record);
		if (record.status === "starting") {
			// 还停在本轮占槽态说明没人接手（取消走的是 cancelled）：不能留着冒充「还在起」。
			record.status = "cancelled";
		}
		return { id, status: record.status };
	};
	try {
		// 回答之后子侧的 turn_end 必须能写回 turn_end：先撤掉待答标记。
		await clearChildQuestions(record.runDir);
		if (stale()) {
			return await abandon();
		}
		await ensurePane(state, record);
		if (stale()) {
			return await abandon();
		}
		await promptWhenReady(state, targetOf(record), message, stale);
		if (stale()) {
			return await abandon();
		}
	} catch (error) {
		if (stale()) {
			return await abandon();
		}
		record.status = "failed";
		throw new ToolError("steer_failed", errorText(error));
	}
	record.status = "running";
	await persist(state, record);
	watch(state, record);
	return { id, status: "running" };
}
