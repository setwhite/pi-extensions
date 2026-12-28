import {
	type StopOptions,
	ToolError,
	type WorktreeCleanup,
} from "../run/index.ts";
import { nodeOf } from "./control.ts";
import { cancel, cursor } from "./graph.ts";
import { pump } from "./launch.ts";
import { changed, type FleetState } from "./types.ts";

export interface Stopped {
	id: string;
	status: "cancelled";
	worktreeCleanup: WorktreeCleanup;
	/** 因为等不到它而取消了排队回合的子代理。 */
	alsoCancelled?: string[];
}

export async function stop(
	state: FleetState,
	id: string,
	options: StopOptions = {},
): Promise<Stopped> {
	const node = nodeOf(state, id);
	if (options.removeWorktree) assertUnused(state, id);
	const also = cancel(state.nodes, id);
	node.stopped = true;
	changed(state);
	const [run] = state.runs.inspect(id);
	const { worktreeCleanup } = run
		? await state.runs.stop(id, options)
		: { worktreeCleanup: "not_applicable" as const };
	pump(state);
	return {
		id,
		status: "cancelled",
		worktreeCleanup,
		...(also.length === 0 ? {} : { alsoCancelled: also }),
	};
}

/** 别的子代理正在这个工作树里干活，删掉会毁掉它的成果。 */
function assertUnused(state: FleetState, id: string): void {
	const users = [...state.nodes.values()].filter(
		(node) => node.spec.home === id && cursor(node)?.state === "active",
	);
	if (users.length > 0)
		throw new ToolError(
			"worktree_in_use",
			`${users.map((user) => user.id).join(", ")} still works in it; stop that first`,
		);
}
