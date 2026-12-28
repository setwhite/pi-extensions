import type { FleetNode, NodeSpec, Turn } from "../protocol/index.ts";
import { assertNewId, ToolError } from "../run/index.ts";
import { bind, referenced, waitingFor, weight } from "./graph.ts";
import { pump } from "./launch.ts";
import { type FleetState, nextOrder } from "./types.ts";

export interface SpawnRequest extends Omit<NodeSpec, "home"> {
	id: string;
	objective: string;
	after?: string[];
	/** 允许它自己派子代理，最多同时占这么多名额。 */
	subagents?: number;
}

export interface Started {
	id: string;
	status: "running" | "interrupting" | "queued";
	/** 排队时还没完成的上游；空表示只差名额。 */
	waitingFor?: string[];
	worktree?: string;
}

export function assertOpen(state: FleetState): void {
	if (state.stopped) throw new ToolError("cancelled", "session has ended");
}

export function nodeOf(state: FleetState, id: string): FleetNode {
	const node = state.nodes.get(id);
	if (node === undefined)
		throw new ToolError("unknown_id", `no run named "${id}" in this session`);
	return node;
}

/** 轮到就启动并等它跑起来，轮不到就排队返回。 */
export async function enter(
	state: FleetState,
	node: FleetNode,
	turn: Turn,
): Promise<Started> {
	state.awaited.add(turn);
	pump(state);
	const launching = state.launches.get(turn);
	if (launching === undefined) {
		state.awaited.delete(turn);
		return {
			id: node.id,
			status: "queued",
			waitingFor: waitingFor(state.nodes, node, turn),
		};
	}
	await launching;
	const worktree = state.runs.inspect(node.id)[0]?.worktree;
	return {
		id: node.id,
		status: "running",
		...(worktree === undefined ? {} : { worktree }),
	};
}

export async function spawn(
	state: FleetState,
	request: SpawnRequest,
): Promise<Started> {
	assertOpen(state);
	const { id, objective, after, subagents = 0, cwd, ...spec } = request;
	const previous = state.nodes.get(id);
	const [run] = state.runs.inspect(id);
	assertNewId(
		id,
		previous !== undefined &&
			!(
				previous.stopped &&
				run?.paneId === undefined &&
				!run?.worktree &&
				!referenced(state.nodes, id)
			),
	);
	const node: FleetNode = {
		id,
		slots: subagents,
		spec,
		turns: [
			{
				state: "waiting",
				order: nextOrder(state),
				text: objective,
				after: bind(state.nodes, after),
			},
		],
	};
	const { maxConcurrent } = state.deps;
	if (weight(node) > maxConcurrent)
		throw new ToolError(
			"invalid_params",
			`subagents must be at most ${maxConcurrent - 1}`,
		);
	if (cwd?.startsWith("@")) node.spec.home = homeId(state, cwd, after);
	else if (cwd !== undefined) node.spec.cwd = cwd;
	state.nodes.set(id, node);
	return enter(state, node, node.turns[0] as Turn);
}

/** 对方的目录要么已经有了，要么保证在自己开始前会有。 */
function homeId(state: FleetState, cwd: string, after: string[] = []): string {
	const home = cwd.slice(1);
	const node = nodeOf(state, home);
	const [view] = state.runs.inspect(home);
	const settled = view !== undefined && view.status !== "starting";
	if (node.stopped || !(settled || after.includes(home)))
		throw new ToolError(
			"invalid_params",
			`cwd "${cwd}" is not available yet; add "${home}" to after`,
		);
	return home;
}
