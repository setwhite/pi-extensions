/**
 * 拓扑的全部规则，纯函数，不碰 IO。
 * 点是子代理，每个点是一串回合；边从一个回合指向它要等的回合。
 * 流水线、扇入、评审回环都只是边的不同画法，这里不区分。
 */
import type { Edge, FleetNode, Turn } from "../protocol/index.ts";
import { ToolError } from "../run/index.ts";

export type Nodes = ReadonlyMap<string, FleetNode>;

export interface Slot {
	node: FleetNode;
	turn: Turn;
}

const ended = (turn: Turn): boolean =>
	turn.state === "done" || turn.state === "cancelled";

/** 当前回合：第一个还没结束的。它不结束，后面的回合不会开始。 */
export function cursor(node: FleetNode): Turn | undefined {
	return node.turns.find((turn) => !ended(turn));
}

export function weight(node: FleetNode): number {
	return 1 + node.slots;
}

/** 已占用的名额。分出去的名额也算，所以整棵树的并发不会超过根的上限。 */
export function load(nodes: Nodes): number {
	let used = 0;
	for (const node of nodes.values()) {
		if (cursor(node)?.state === "active") used += weight(node);
	}
	return used;
}

function turnAt(nodes: Nodes, edge: Edge): Turn | undefined {
	return nodes.get(edge.id)?.turns[edge.turn];
}

/** 名字绑定到对方此刻最后一个排定的回合。之后再追加的回合不影响这条边。 */
export function bind(nodes: Nodes, ids: readonly string[] = []): Edge[] {
	return [...new Set(ids)].map((id) => {
		const node = nodes.get(id);
		if (node === undefined) {
			const known = [...nodes.keys()].join(", ") || "none";
			throw new ToolError(
				"unknown_id",
				`after: no subagent named "${id}". Spawn it first. Known: ${known}`,
			);
		}
		const turn = node.turns.findLastIndex(({ state }) => state !== "cancelled");
		if (node.stopped || turn < 0) {
			throw new ToolError("cancelled", `after: "${id}" was stopped`);
		}
		return { id, turn };
	});
}

/** 还没满足的上游。 */
export function unmet(nodes: Nodes, turn: Turn): string[] {
	return turn.after
		.filter((edge) => turnAt(nodes, edge)?.state !== "done")
		.map(({ id }) => id);
}

/** 一个排队的回合在等谁。等自己前一个回合时列出自己。空表示只差名额。 */
export function waitingFor(
	nodes: Nodes,
	node: FleetNode,
	turn: Turn,
): string[] {
	const own = cursor(node) === turn ? [] : [node.id];
	return [...new Set([...own, ...unmet(nodes, turn)])];
}

/** 还有排队的回合要读它的结果：id 不能让给新任务，否则边会指错。 */
export function referenced(nodes: Nodes, id: string): boolean {
	return [...nodes.values()].some((node) =>
		node.turns.some(
			({ state, after }) =>
				state === "waiting" && after.some((edge) => edge.id === id),
		),
	);
}

/** 上游齐了、只差名额的回合，先到先得。 */
export function ready(nodes: Nodes): Slot[] {
	const found: Slot[] = [];
	for (const node of nodes.values()) {
		const turn = cursor(node);
		if (turn?.state === "waiting" && unmet(nodes, turn).length === 0)
			found.push({ node, turn });
	}
	return found.sort((a, b) => a.turn.order - b.turn.order);
}

/** 还在等这个回合的子代理。 */
export function dependents(nodes: Nodes, id: string, turn: Turn): string[] {
	const index = nodes.get(id)?.turns.indexOf(turn);
	const waiting = [...nodes.values()].filter((node) =>
		node.turns.some(
			({ state, after }) =>
				state === "waiting" &&
				after.some((edge) => edge.id === id && edge.turn === index),
		),
	);
	return waiting.map((node) => node.id);
}

/**
 * 取消一个子代理剩下的回合，以及所有因此永远等不到上游的回合。
 * 已完成的回合不受影响。返回被牵连的其他子代理。
 */
export function cancel(nodes: Nodes, id: string): string[] {
	const hit = new Set<string>();
	const drop = (node: FleetNode, from: number): void => {
		for (const [index, turn] of node.turns.entries()) {
			if (index < from || ended(turn)) continue;
			turn.state = "cancelled";
			for (const other of nodes.values()) {
				const next = other.turns.findIndex(
					({ state, after }) =>
						state === "waiting" &&
						after.some((edge) => edge.id === node.id && edge.turn === index),
				);
				if (next < 0) continue;
				if (other.id !== id) hit.add(other.id);
				drop(other, next);
			}
		}
		// 一次都没跑过的子代理没有可续的会话，直接算停掉。
		if (node.runKey === undefined && cursor(node) === undefined)
			node.stopped = true;
	};
	const node = nodes.get(id);
	if (node) drop(node, 0);
	return [...hit];
}

/** 还会有进展：有回合在跑，或只差名额。等人处理的回合不算。 */
export function busy(nodes: Nodes): boolean {
	return load(nodes) > 0 || ready(nodes).length > 0;
}
