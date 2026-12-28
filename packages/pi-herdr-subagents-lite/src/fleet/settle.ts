import type { Envelope } from "../protocol/index.ts";
import { cursor, dependents } from "./graph.ts";
import { handoffOf, inputsOf } from "./handoff.ts";
import { pump } from "./launch.ts";
import { changed, type FleetState } from "./types.ts";

/**
 * 一个回合停下了。完成且有下游在等：结果直接交给下游，父代理不必看。
 * 其余情况都要告诉父代理：图的出口、失败、提问。
 */
export function settle(state: FleetState, envelope: Envelope): Promise<void> {
	const node = state.nodes.get(envelope.id);
	const turn = node && cursor(node);
	if (
		node?.runKey !== envelope.runKey ||
		turn?.state !== "active" ||
		envelope.notice !== undefined
	)
		return state.deps.deliver(envelope);

	const waiting = dependents(state.nodes, envelope.id, turn);
	const inputs = inputsOf(state.nodes, turn);
	const outgoing: Envelope = {
		...envelope,
		...(inputs === undefined ? {} : { inputs }),
	};
	const finished = envelope.status === "done";
	if (finished) {
		turn.state = "done";
		turn.result = handoffOf(envelope);
	} else {
		turn.state = "held";
		if (waiting.length > 0) outgoing.blocking = waiting;
	}
	changed(state);
	// 先交付再启动下游：两者同一拍完成，嵌套的一侧不会在中间误判成没事可做。
	const delivered =
		finished && waiting.length > 0
			? Promise.resolve()
			: state.deps.deliver(outgoing);
	pump(state);
	return delivered;
}
