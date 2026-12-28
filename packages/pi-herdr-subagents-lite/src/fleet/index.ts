import {
	type Envelope,
	type FleetMeta,
	type FleetNode,
	fleetPath,
} from "../protocol/index.ts";
import {
	createRunService,
	type RunView,
	type StopOptions,
} from "../run/index.ts";
import { type SpawnRequest, type Started, spawn } from "./control.ts";
import { busy } from "./graph.ts";
import { pump } from "./launch.ts";
import { createLedger } from "./ledger.ts";
import { reap, restore } from "./restore.ts";
import { settle } from "./settle.ts";
import { steer } from "./steer.ts";
import { type Stopped, stop } from "./stop.ts";
import type { FleetDeps, FleetState } from "./types.ts";
import { type FleetRow, inspect, rowOf } from "./view.ts";

export interface Fleet {
	spawn(request: SpawnRequest): Promise<Started>;
	steer(id: string, message: string, after?: string[]): Promise<Started>;
	stop(id: string, options?: StopOptions): Promise<Stopped>;
	inspect(id?: string): Promise<FleetRow[]>;
	/** 不读盘的快照，给界面用。 */
	rows(): FleetRow[];
	/** 还会有进展。能派子代理的子代理据此判断自己做完没有。 */
	busy(): boolean;
	/** 这条结算仍归本会话管，可以继续操作。 */
	owns(envelope: Envelope): boolean;
	/** 停止观察，pane 继续跑。之后可以从账本接回。 */
	shutdown(): Promise<void>;
	/** 停止观察并关掉所有 pane。 */
	close(): Promise<{ failed: Array<{ id: string; reason: string }> }>;
}

/** 一个父会话的全部子代理：谁等谁、谁先跑、结果交给谁、父进程没了怎么办。 */
export async function openFleet(deps: FleetDeps): Promise<Fleet> {
	const nodes = new Map<string, FleetNode>();
	const ledger = createLedger(deps.file, nodes, deps.onProblem);
	const previous = await ledger.claim();
	const initialRuns = previous
		? await restore(nodes, previous, deps.runsDir)
		: [];
	const { file: _file, maxConcurrent: _max, deliver, onChange, ...rest } = deps;
	const runs = createRunService({
		...rest,
		initialRuns,
		stageSettlement: (envelope) => settle(state, envelope),
		onSettled: () => onChange?.(),
		onRecordChange: (record) => ledger.saveRun(record),
		isSuperseded: () => ledger.superseded(),
		onPaneClosed: (record) => reap(deps, fleetPath(record.runDir)),
	});
	const state: FleetState = {
		deps: { ...deps, deliver },
		nodes,
		runs,
		ledger,
		stopped: false,
		launches: new Map(),
		awaited: new WeakSet(),
	};
	for (const { id } of initialRuns) runs.watch(id);
	if (nodes.size > 0) pump(state);

	const viewOf = (id: string): RunView | undefined => runs.inspect(id)[0];
	return {
		spawn: (request) => spawn(state, request),
		steer: (id, message, after) => steer(state, id, message, after),
		stop: (id, options) => stop(state, id, options),
		inspect: (id) => inspect(state, id),
		rows: () =>
			[...nodes.values()].map((node) => rowOf(nodes, node, viewOf(node.id))),
		busy: () => busy(nodes),
		owns({ id, runKey, status }) {
			const node = nodes.get(id);
			// 没启动成的子代理本来就没有可操作的对象，不必当成历史结果提醒。
			if (status === "cancelled") return true;
			return node !== undefined && !node.stopped && node.runKey === runKey;
		},
		async shutdown() {
			state.stopped = true;
			runs.shutdown();
			await ledger.settled();
		},
		async close() {
			state.stopped = true;
			await ledger.seal();
			return runs.closeChildren();
		},
	};
}

/** 上一个进程没来得及收尾，还有子代理在跑或在排队：会话一打开就该接回。 */
export function hasLiveWork(meta: FleetMeta): boolean {
	return (
		!meta.closed && busy(new Map(meta.nodes.map((node) => [node.id, node])))
	);
}

export type { SpawnRequest, Started } from "./control.ts";
export type { Stopped } from "./stop.ts";
export type { FleetDeps } from "./types.ts";
export type { FleetRow, FleetStatus } from "./view.ts";
