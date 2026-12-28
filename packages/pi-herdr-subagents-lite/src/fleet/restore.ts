import {
	type FleetMeta,
	fleetPath,
	readFleet,
	readRunMeta,
	runDirOf,
	writeFleet,
} from "../protocol/index.ts";
import { errorText, isActive, type RunRecord, recordOf } from "../run/index.ts";
import { cancel, cursor } from "./graph.ts";
import type { FleetDeps, FleetState } from "./types.ts";

/**
 * 从账本接回上一个进程留下的子代理。
 * 正常关闭的会话：没跑完的回合转为 held，续跑时按原会话重开 pane。
 * 重载或异常退出：pane 多半还在，直接接着观察；不在了 watcher 自己会发现。
 */
export async function restore(
	nodes: FleetState["nodes"],
	meta: FleetMeta,
	runsDir: string,
): Promise<RunRecord[]> {
	const records: RunRecord[] = [];
	for (const node of meta.nodes) {
		nodes.set(node.id, node);
		if (node.runKey === undefined) continue;
		const saved = await readRunMeta(runDirOf(runsDir, node.runKey));
		if (saved === undefined) {
			node.stopped = true; // 记录已过期清理，没有可续的会话。
			continue;
		}
		const record = recordOf(saved);
		reconcile(node, record, meta.closed === true);
		records.push(record);
	}
	for (const node of meta.nodes) if (node.stopped) cancel(nodes, node.id);
	return records;
}

/** 账本与 run.json 分两次写，崩溃可能落在中间。以更保守的一方为准。 */
function reconcile(
	node: FleetMeta["nodes"][number],
	record: RunRecord,
	closed: boolean,
): void {
	const turn = cursor(node);
	if (closed) record.paneId = undefined;
	if (!isActive(record.status)) {
		if (turn?.state === "active") turn.state = "held";
		return;
	}
	if (turn?.state !== "active") record.status = "done";
	else if (closed || record.status === "starting") {
		// starting 说不清任务送没送到，交给父代理决定。
		record.status = "failed";
		turn.state = "held";
	} else record.status = "running";
}

/** 关掉一个子代理自己派出的所有 pane，逐层往下。它的进程已经没了，只能由上级回收。 */
export async function reap(
	deps: Pick<FleetDeps, "client" | "runsDir" | "onProblem">,
	file: string,
): Promise<void> {
	const meta = await readFleet(file);
	if (meta === undefined || meta.closed) return;
	await writeFleet(file, { ...meta, closed: true });
	await Promise.all(
		meta.nodes.map(async ({ id, runKey }) => {
			if (runKey === undefined) return;
			const runDir = runDirOf(deps.runsDir, runKey);
			const run = await readRunMeta(runDir);
			if (run?.paneId !== undefined)
				await deps.client
					.closePane(run.paneId)
					.catch((error: unknown) =>
						deps.onProblem(`${id}: pane close failed: ${errorText(error)}`),
					);
			await reap(deps, fleetPath(runDir));
		}),
	);
}
