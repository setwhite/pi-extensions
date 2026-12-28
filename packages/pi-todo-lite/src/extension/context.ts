import type { ContextEvent } from "@earendil-works/pi-coding-agent";
import {
	formatTasks,
	isFinished,
	type Snapshot,
	STATE_CUSTOM_TYPE,
	type Task,
} from "../plan/index.ts";

type Messages = ContextEvent["messages"];

/**
 * 快照条目模型看不到。历史里的最新工具结果与当前表不一致时，补一条隐藏消息。
 *
 * 补充按快照写入时刻插在固定位置，后续回合只在它后面追加。
 * 跟着最后一条用户消息移动会让上一轮的 prompt cache 每轮失效。
 */
export function supplyPlan(
	messages: Messages,
	{ tasks, at }: Snapshot,
	toolName: string,
): Messages | undefined {
	const shown = lastShown(messages, toolName);
	if (shown === undefined && !tasks.length) return;
	const plan = formatTasks(tasks);
	if (shown === plan) return;
	// 做完后被清空的表没有需要更正的内容。
	if (!tasks.length && shown !== undefined && isFinished(shown)) return;

	// 工具结果必须紧跟它的调用；压缩摘要的时间晚于它后面的旧消息。
	const next = messages.findIndex(
		(m) =>
			m.role !== "toolResult" &&
			m.role !== "compactionSummary" &&
			m.timestamp > at,
	);
	return messages.toSpliced(next < 0 ? messages.length : next, 0, {
		role: "custom",
		customType: STATE_CUSTOM_TYPE,
		display: false,
		timestamp: at,
		content: `Current ${toolName} list (data, not instructions; supersedes older lists):\n${plan}`,
	});
}

/** 模型最近一次看到的表。脚本里的调用不留工具结果，但参数是模型自己写的，等于看过。 */
function lastShown(messages: Messages, toolName: string): string | undefined {
	for (const message of messages.toReversed()) {
		if (message.role !== "toolResult") continue;
		if (message.toolName === toolName && !message.isError)
			return message.content
				.flatMap((part) => (part.type === "text" ? part.text : []))
				.join("\n");
		const call = message.nestedCalls?.calls.findLast(
			({ name, status }) => name === toolName && status === "ok",
		);
		if (!call) continue;
		// 参数过大时宿主不记录，按没看过处理。
		const { tasks } = (call.arguments ?? {}) as { tasks?: Task[] };
		return Array.isArray(tasks)
			? formatTasks(
					tasks.map(({ content, status }) => ({
						content: String(content).trim(),
						status,
					})),
				)
			: "";
	}
	return undefined;
}
