import type { FleetRow, FleetStatus } from "../fleet/index.ts";

const RUNNING: readonly FleetStatus[] = ["starting", "running", "interrupting"];

/** 状态栏的一行。没有活着的子代理时返回 undefined，把位置让出来。 */
export function statusText(rows: readonly FleetRow[]): string | undefined {
	const count = (wanted: readonly FleetStatus[]): number =>
		rows.filter(({ status }) => wanted.includes(status)).length;
	const parts = [
		[count(RUNNING), "running"],
		[count(["queued"]), "queued"],
		[count(["needs_input"]), "needs input"],
	]
		.filter(([total]) => total !== 0)
		.map(([total, label]) => `${total} ${label}`);
	return parts.length === 0 ? undefined : `subagents: ${parts.join(", ")}`;
}

function duration(seconds: number): string {
	return seconds < 60
		? `${seconds}s`
		: `${Math.floor(seconds / 60)}m${seconds % 60}s`;
}

function line(row: FleetRow, width: number): string {
	const notes = [
		row.runningSec === undefined ? "" : duration(row.runningSec),
		row.waitingFor === undefined
			? ""
			: `waiting for ${row.waitingFor.join(", ")}`,
		row.worktree === undefined ? "" : `worktree ${row.worktree}`,
	].filter(Boolean);
	return [row.id.padEnd(width), row.status, ...notes].join("  ");
}

/** /subagents 的列表。孙代缩进在自己的上级下面。 */
export function listText(rows: readonly FleetRow[]): string {
	if (rows.length === 0) return "no subagents in this session";
	const width = Math.max(...rows.map(({ id }) => id.length));
	return rows
		.flatMap((row) => [
			line(row, width),
			...(row.children ?? []).map(
				(child) => `  - ${child.id}  ${child.status}`,
			),
		])
		.join("\n");
}
