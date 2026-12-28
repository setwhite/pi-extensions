import {
	type FleetNode,
	fleetPath,
	type RunStatus,
	readChildResult,
	readFleet,
	readRunMeta,
	runDirOf,
} from "../protocol/index.ts";
import type { RunView } from "../run/index.ts";
import { cursor, type Nodes, waitingFor } from "./graph.ts";
import type { FleetState } from "./types.ts";

export type FleetStatus = RunStatus | "queued";

/** 模型和人看到的一行。会话文件、run 目录和 pane id 不在这里出现。 */
export interface FleetRow {
	id: string;
	status: FleetStatus;
	/** 排队时还没完成的上游。 */
	waitingFor?: string[];
	runningSec?: number;
	/** 正在跑的子代理最近说的话。 */
	latest?: string;
	cwd?: string;
	worktree?: string;
	/** 最近一次完整回答的文件。 */
	output?: string;
	/** 它自己派出的子代理。 */
	children?: Array<{ id: string; status: FleetStatus }>;
}

const LATEST_CHARS = 200;

function statusOf(
	node: FleetNode,
	view: Pick<RunView, "status"> | undefined,
): FleetStatus {
	if (node.stopped) return "cancelled";
	const turn = cursor(node);
	if (turn?.state === "waiting") return "queued";
	return view?.status ?? "starting";
}

/** 不读盘的部分，界面刷新用它。 */
export function rowOf(
	nodes: Nodes,
	node: FleetNode,
	view: RunView | undefined,
): FleetRow {
	const row: FleetRow = { id: node.id, status: statusOf(node, view) };
	const turn = cursor(node);
	if (turn?.state === "waiting") {
		const upstream = waitingFor(nodes, node, turn);
		if (upstream.length > 0) row.waitingFor = upstream;
	}
	if (turn?.state === "active" && turn.startedAt !== undefined)
		row.runningSec = Math.round((Date.now() - turn.startedAt) / 1000);
	if (view) row.cwd = view.cwd;
	if (view?.worktree !== undefined) row.worktree = view.worktree;
	return row;
}

/** 孙代归子代理管，这里只读它留在盘上的账本和 run.json。 */
async function childrenOf(
	runDir: string,
	runsDir: string,
): Promise<FleetRow["children"]> {
	const own = await readFleet(fleetPath(runDir));
	if (own === undefined || own.nodes.length === 0) return undefined;
	return Promise.all(
		own.nodes.map(async (node) => {
			const meta =
				node.runKey === undefined
					? undefined
					: await readRunMeta(runDirOf(runsDir, node.runKey));
			return { id: node.id, status: statusOf(node, meta) };
		}),
	);
}

export async function inspect(
	{ nodes, runs, deps }: FleetState,
	id?: string,
): Promise<FleetRow[]> {
	const picked = [...nodes.values()].filter(
		(node) => id === undefined || node.id === id,
	);
	return Promise.all(
		picked.map(async (node) => {
			const view = runs.inspect(node.id)[0];
			const row = rowOf(nodes, node, view);
			if (view === undefined) return row;
			const result = await readChildResult(view.runDir).catch(() => undefined);
			if (result?.output !== undefined) row.output = result.output;
			if (row.runningSec !== undefined && result?.text)
				row.latest = result.text.slice(-LATEST_CHARS);
			if (node.slots > 0) {
				const children = await childrenOf(view.runDir, deps.runsDir);
				if (children !== undefined) row.children = children;
			}
			return row;
		}),
	);
}
