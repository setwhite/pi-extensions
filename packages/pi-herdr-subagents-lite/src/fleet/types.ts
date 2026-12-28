import type { Envelope, FleetNode, Turn } from "../protocol/index.ts";
import type { RunService, RunServiceDeps } from "../run/index.ts";
import type { Ledger } from "./ledger.ts";

export interface FleetDeps
	extends Pick<
		RunServiceDeps,
		| "client"
		| "cwd"
		| "child"
		| "runsDir"
		| "sessionsDir"
		| "excludeTools"
		| "summaryMaxChars"
		| "interruptGraceMs"
		| "stallWarnMs"
		| "workspaceId"
		| "emptyResultGraceMs"
		| "onProblem"
	> {
	/** 本会话的账本文件。 */
	file: string;
	/** 同时活跃的名额，含分给子代理的部分。 */
	maxConcurrent: number;
	/** 需要让父代理知道的结算。被下游消费掉的不会到这里。 */
	deliver(envelope: Envelope): Promise<void>;
	/** 图有变化，界面该刷新了。 */
	onChange?(): void;
}

export interface FleetState {
	deps: FleetDeps;
	nodes: Map<string, FleetNode>;
	runs: RunService;
	ledger: Ledger;
	stopped: boolean;
	/** 正在启动的回合。调用方等的是自己那一个。 */
	launches: Map<Turn, Promise<void>>;
	/** 有调用方在等的回合：失败直接抛给它，不再另发通知。 */
	awaited: WeakSet<Turn>;
}

/** 账本落盘并通知界面。 */
export function changed(state: FleetState): void {
	state.ledger.save();
	state.deps.onChange?.();
}

export function nextOrder(state: FleetState): number {
	let last = 0;
	for (const node of state.nodes.values())
		for (const turn of node.turns) last = Math.max(last, turn.order);
	return last + 1;
}
