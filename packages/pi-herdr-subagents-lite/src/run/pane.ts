import { HerdrError } from "../herdr/index.ts";
import { errorText, paneGone, ToolError } from "./errors.ts";
import { agentNameOf } from "./record.ts";
import { startAgentWhenReady } from "./start.ts";
import type { RunRecord, RunState } from "./state.ts";

/** 关掉过 pane 的 run 再续跑时重开一个 pane，沿用原 session 与启动参数。 */
export async function ensurePane(
	state: RunState,
	record: RunRecord,
	aborted?: () => boolean,
): Promise<void> {
	if (record.paneId !== undefined) return;
	const base = {
		cwd: record.worktree?.path ?? record.cwd,
		label: record.id,
		env: record.env,
		workspaceId: state.workspaceId,
	};
	const paneId = await state.client.createTab(
		record.worktree === undefined
			? base
			: { ...base, workspaceId: record.worktree.workspaceId },
	);
	record.paneId = paneId;
	await startAgentWhenReady(
		state,
		{
			name: agentNameOf(record),
			paneId,
			args: record.args,
			kind: record.kind,
		},
		aborted,
	);
}

const READY_BUDGET_MS = 30_000;
const READY_POLL_MS = 100;

function isStarting(error: unknown): boolean {
	return (
		error instanceof HerdrError &&
		(error.code === "agent_not_ready" || error.code === "agent_not_found")
	);
}

/**
 * 等 herdr 把这个 pane 的 agent 标成 interactive_ready。
 * 必须用 agent.get 轮询：只有它的 handler 会推进启动状态，agent.list 与 agent.prompt 都不会，
 * 不轮询的话 agent.start 会一直停在 launch pending，prompt 回 agent_not_ready 直到超时。
 * aborted 在每一拍复查：等就绪期间 run 可能已经被 stop / closeChildren 取消。
 */
async function awaitAgentReady(
	state: RunState,
	target: string,
	deadline: number,
	aborted?: () => boolean,
): Promise<void> {
	for (;;) {
		if (aborted?.() === true) {
			return;
		}
		try {
			const agent = await state.client.getAgent(target);
			if (agent.interactiveReady) {
				return;
			}
		} catch (error) {
			if (!isStarting(error)) {
				throw error;
			}
		}
		if (aborted?.() === true) {
			return;
		}
		if (state.now() >= deadline) {
			throw new HerdrError(
				"agent_not_ready",
				`agent ${target} was not interactive within ${READY_BUDGET_MS}ms`,
			);
		}
		await state.delay(READY_POLL_MS);
	}
}

/**
 * 刚起的 agent 要等 herdr 把它认成这个 pane 的具名 agent；在那之前 prompt 回 agent_not_ready。
 * 只有明确未投递才抛错。确认丢失时返回告警，调用方仍按已投递处理，不回滚、不重放。
 * aborted 在每次投递前复查：等就绪期间 run 可能已经被 stop / closeChildren 取消。
 */
export async function promptWhenReady(
	state: RunState,
	target: string,
	message: string,
	aborted?: () => boolean,
): Promise<ToolError | undefined> {
	const deadline = state.now() + READY_BUDGET_MS;
	for (;;) {
		await awaitAgentReady(state, target, deadline, aborted);
		if (aborted?.() === true) {
			return;
		}
		try {
			await state.client.prompt(target, message);
			return;
		} catch (error) {
			if (!isStarting(error)) {
				if (
					error instanceof HerdrError &&
					(paneGone(error) || error.code === "herdr_closed")
				)
					throw error;
				return new ToolError(
					"submission_unconfirmed",
					`Prompt may have been delivered. Check the run before retrying. ${errorText(error)}`,
				);
			}
			if (state.now() >= deadline) throw error;
			await state.delay(READY_POLL_MS);
		}
	}
}

export async function closePaneOf(
	state: RunState,
	record: RunRecord,
): Promise<string | undefined> {
	const paneId = record.paneId;
	if (paneId === undefined) {
		return;
	}
	const generation = record.generation;
	record.paneId = undefined;
	try {
		await state.client.closePane(paneId);
		await state.onPaneClosed?.(record);
	} catch (error) {
		// 在途关闭先交出句柄以免重复关闭；失败只在没有新 pane 时还回句柄。
		if (
			record.paneId === undefined &&
			(record.generation === generation || record.status === "cancelled")
		)
			record.paneId = paneId;
		const reason = errorText(error);
		state.onProblem(`${record.id}: pane close failed: ${reason}`);
		return reason;
	}
}
