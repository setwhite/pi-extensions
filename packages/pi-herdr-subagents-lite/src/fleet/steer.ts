import type { Turn } from "../protocol/index.ts";
import { ToolError } from "../run/index.ts";
import { assertOpen, enter, nodeOf, type Started } from "./control.ts";
import { bind, cursor, waitingFor } from "./graph.ts";
import { changed, type FleetState, nextOrder } from "./types.ts";

/**
 * 不带 after：现在就改方向。在跑就打断，停下了就接着跑，还在排队就并进下一回合。
 * 带 after：追加一个回合，等上游完成后连同它们的结果一起送达，不打断当前回合。
 */
export async function steer(
	state: FleetState,
	id: string,
	message: string,
	after: string[] = [],
): Promise<Started> {
	assertOpen(state);
	const node = nodeOf(state, id);
	if (node.stopped)
		throw new ToolError(
			"cancelled",
			`"${id}" was stopped; spawn a new run instead`,
		);
	const current = cursor(node);
	if (current?.state === "held") {
		// 续跑的是同一个回合，可能已有别人在等它。再加边就可能成环。
		if (after.length > 0)
			throw new ToolError(
				"invalid_params",
				`"${id}" stopped before finishing; steer it without after first`,
			);
		const retry: Partial<Turn> = current.unsent
			? { text: `${current.text}\n\n${message}` }
			: { text: message, after: [] };
		Object.assign(current, retry, {
			state: "waiting",
			order: nextOrder(state),
		});
		return enter(state, node, current);
	}
	if (after.length === 0 && current?.state === "active") {
		await state.runs.steer(id, message);
		return { id, status: "interrupting" };
	}
	if (after.length === 0 && current?.state === "waiting") {
		current.text += `\n\n${message}`;
		changed(state);
		return {
			id,
			status: "queued",
			waitingFor: waitingFor(state.nodes, node, current),
		};
	}
	const turn: Turn = {
		state: "waiting",
		order: nextOrder(state),
		text: message,
		after: bind(state.nodes, after),
	};
	node.turns.push(turn);
	return enter(state, node, turn);
}
