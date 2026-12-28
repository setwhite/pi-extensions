import { STATUSES, type Status, type Task } from "./types.ts";

const FORBIDDEN_RUN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cf}]+/gu;

/** 整条转义序列（CSI / OSC / Fe）：只删 ESC 会留下 `[31m` 这种残渣。 */
const ESCAPE_SEQUENCE =
	// biome-ignore lint/suspicious/noControlCharactersInRegex: 要匹配的就是 ESC / BEL 本身 —— 账本侧靠这条把转义序列整条丢掉
	/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\|$)|[@-Z\\-_])/g;

export const STATE_CUSTOM_TYPE = "pi-todo-state";

export type Snapshot = {
	tasks: Task[];
	/** 写入时刻（毫秒）。上下文补充靠它落在固定位置。 */
	at: number;
};

/** 取最后一条有效快照；坏快照整条跳过。 */
export function replaySnapshot(entries: readonly unknown[]): Snapshot {
	for (let index = entries.length - 1; index >= 0; index -= 1) {
		const entry = entries[index];
		const tasks = readSnapshot(entry);
		if (tasks === undefined) continue;
		const at = isRecord(entry) ? Date.parse(String(entry.timestamp)) : 0;
		return { tasks, at: Number.isNaN(at) ? 0 : at };
	}
	return { tasks: [], at: 0 };
}

export function replayTasks(entries: readonly unknown[]): Task[] {
	return replaySnapshot(entries).tasks;
}

/** 快照里的换行压成空格：老账本留了换行不该让整张表消失。 */
function readSnapshot(entry: unknown): Task[] | undefined {
	if (
		!isRecord(entry) ||
		entry.type !== "custom" ||
		entry.customType !== STATE_CUSTOM_TYPE
	)
		return undefined;

	const data = entry.data;
	if (!isRecord(data) || !Array.isArray(data.tasks)) return undefined;

	const tasks: Task[] = [];
	for (const item of data.tasks) {
		if (!isRecord(item)) return undefined;
		if (typeof item.content !== "string") return undefined;
		if (
			typeof item.status !== "string" ||
			!(STATUSES as readonly string[]).includes(item.status)
		)
			return undefined;
		const content = item.content
			.replace(ESCAPE_SEQUENCE, "")
			.replace(FORBIDDEN_RUN, " ")
			.trim();
		if (content === "") return undefined;
		tasks.push({ content, status: item.status as Status });
	}
	return tasks;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
