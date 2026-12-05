import type { RunMeta, RunStatus } from "pi-herdr-subagents-lite/protocol";
import {
	listRunMetas,
	readChildResult,
} from "pi-herdr-subagents-lite/protocol";
import { type InspectCommand, parse, target } from "./args.ts";
import { paneMissing } from "./panes.ts";
import { resolveTarget } from "./resolve.ts";
import type { Runtime } from "./runtime.ts";
import { historyOverflowLine, listLine, viewLines } from "./view.ts";

/** 历史视图上限：超过就截断，并在末尾补一行总数。 */
const HISTORY_LIMIT = 20;

/** 活跃态：还在跑或等回答；needs_input 不占槽，但仍是活的。 */
const LIVE: readonly RunStatus[] = [
	"starting",
	"running",
	"interrupting",
	"needs_input",
];

/** 未清理 worktree：已结束但目录还在盘的记录也得留着，否则用户无从下手。 */
function standing(meta: RunMeta): boolean {
	return meta.worktree !== undefined && meta.worktreeCleanup !== "removed";
}

/** 默认只看活跃态与未清理 worktree；--history 才把已结束的记录也算进来。 */
function kept(meta: RunMeta, history: boolean): boolean {
	return history || LIVE.includes(meta.status) || standing(meta);
}

export function parseInspect(args: string[]): InspectCommand {
	const { values, positionals } = parse(args, {
		all: { type: "boolean" },
		history: { type: "boolean" },
	});
	const command: InspectCommand = {
		name: "inspect",
		all: values.all === true,
		history: values.history === true,
	};
	if (positionals[0] !== undefined) {
		command.target = target(positionals, "inspect");
	}
	return command;
}

export async function inspectCommand(
	runtime: Runtime,
	command: InspectCommand,
): Promise<number> {
	const panes = await runtime.panes();
	if (command.target !== undefined) {
		// 有 target 就能查任意单条：终态历史记录也照常渲染。
		const meta = await resolveTarget(
			runtime.runsDir,
			runtime.cwd,
			command.target,
		);
		const result = await readChildResult(meta.runDir);
		for (const line of viewLines(meta, result, paneMissing(meta, panes))) {
			runtime.io.out(line);
		}
		return 0;
	}
	const metas = await listRunMetas(runtime.runsDir);
	const inScope =
		command.all === true
			? metas
			: metas.filter((meta) => meta.cwd === runtime.cwd);
	const visible = inScope.filter((meta) => kept(meta, command.history));
	if (visible.length === 0) {
		runtime.io.out("(no runs)");
		return 0;
	}
	// listRunMetas 已按 updatedAt 降序，历史视图直接按该序截断。
	const rows = command.history ? visible.slice(0, HISTORY_LIMIT) : visible;
	for (const meta of rows) {
		runtime.io.out(listLine(meta, paneMissing(meta, panes)));
	}
	if (rows.length < visible.length) {
		runtime.io.out(historyOverflowLine(rows.length, visible.length));
	}
	return 0;
}
