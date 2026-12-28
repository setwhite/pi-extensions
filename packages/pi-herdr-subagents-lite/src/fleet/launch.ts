import type { Envelope, FleetNode, Turn } from "../protocol/index.ts";
import { errorText, ToolError } from "../run/index.ts";
import { cancel, dependents, load, ready, weight } from "./graph.ts";
import { resultsText } from "./handoff.ts";
import { changed, type FleetState } from "./types.ts";

/** 名额够就按顺序启动。队首放不下就停：让小任务插队会饿死要名额多的任务。 */
export function pump(state: FleetState): void {
	if (state.stopped) return;
	let free = state.deps.maxConcurrent - load(state.nodes);
	for (const { node, turn } of ready(state.nodes)) {
		free -= weight(node);
		if (free < 0) break;
		turn.state = "active";
		turn.startedAt = Date.now();
		const launching = start(state, node, turn).finally(() => {
			state.launches.delete(turn);
			changed(state);
			pump(state);
		});
		state.launches.set(turn, launching);
		launching.catch((error: unknown) => {
			if (!state.awaited.has(turn)) report(state, node, turn, error);
		});
	}
	changed(state);
}

function homeOf(state: FleetState, node: FleetNode): string | undefined {
	const { home, cwd } = node.spec;
	if (home === undefined) return cwd;
	const [view] = state.runs.inspect(home);
	if (view === undefined)
		throw new ToolError("unknown_id", `cwd: "${home}" is no longer available`);
	return view.worktree ?? view.cwd;
}

async function start(
	state: FleetState,
	node: FleetNode,
	turn: Turn,
): Promise<void> {
	const results = resultsText(state.nodes, turn);
	try {
		if (node.runKey !== undefined) {
			const message = [turn.text, results].filter(Boolean).join("\n\n");
			await state.runs.steer(node.id, message);
			turn.unsent = undefined;
			return;
		}
		const { home: _home, ...spec } = node.spec;
		const launching = state.runs.spawn({
			...spec,
			id: node.id,
			cwd: homeOf(state, node),
			objective: turn.text,
			results,
			...(node.slots > 0 ? { slots: node.slots } : {}),
		});
		// 记录在第一个 await 之前就登记好了，账本要赶在 pane 出现前记下它。
		node.runKey = state.runs.inspect(node.id)[0]?.runKey;
		changed(state);
		await launching;
	} catch (error) {
		if (error instanceof ToolError && error.code === "submission_unconfirmed")
			throw error; // 可能已经送达，照常观察。
		throw abandon(state, node, turn, error);
	}
}

/** 没跑起来。会话还在的等人续跑；从没成功启动过的连同下游一起取消，id 让出来。 */
function abandon(
	state: FleetState,
	node: FleetNode,
	turn: Turn,
	error: unknown,
): unknown {
	if (turn.state !== "active") return error;
	const [view] = state.runs.inspect(node.id);
	if (view && view.status !== "cancelled") {
		turn.state = "held";
		turn.unsent = true;
		return error;
	}
	node.runKey = undefined;
	const also = cancel(state.nodes, node.id);
	if (also.length === 0) return error;
	return new ToolError(
		error instanceof ToolError ? error.code : "spawn_failed",
		`${errorText(error)}. Also cancelled: ${also.join(", ")}`,
	);
}

/** 排队后才启动的回合没有调用方在等，失败要当成结算告诉父代理。 */
function report(
	state: FleetState,
	node: FleetNode,
	turn: Turn,
	error: unknown,
): void {
	const code = error instanceof ToolError ? error.code : undefined;
	if (state.stopped || code === "cancelled") return;
	if (code === "submission_unconfirmed") {
		state.deps.onProblem(`${node.id}: ${errorText(error)}`);
		return;
	}
	const envelope: Envelope = {
		id: node.id,
		status: turn.state === "held" ? "failed" : "cancelled",
		attempt: turn.order,
		paths: {},
		summary: `could not start: ${errorText(error)}`,
	};
	if (node.runKey !== undefined) envelope.runKey = node.runKey;
	const blocking = dependents(state.nodes, node.id, turn);
	if (blocking.length > 0) envelope.blocking = blocking;
	state.deps
		.deliver(envelope)
		.catch((cause: unknown) => state.deps.onProblem(errorText(cause)));
}
