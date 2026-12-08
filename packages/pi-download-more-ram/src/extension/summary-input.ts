import type { CompactionPlan } from "../compaction/index.ts";
import { type BranchMessage, renderMessage } from "./branch.ts";
import { toolCacheKey, toolCacheTarget } from "./cache-key.ts";
import type { SessionScope } from "./scope.ts";

/** 热区里被换掉的工具输出复用内存/在途/磁盘预热事实做一句摘要。 */
export async function notesFor(
	scope: SessionScope,
	edits: CompactionPlan["edits"],
	byId: ReadonlyMap<string, BranchMessage>,
	signal?: AbortSignal,
): Promise<Map<string, string>> {
	const notes = new Map<string, string>();
	await Promise.all(
		edits.map(async (edit) => {
			const message = byId.get(edit.entryId);
			if (message === undefined) return;
			const body = renderMessage(message);
			const key = await toolCacheKey(message.id, body);
			const target = toolCacheTarget(
				scope.agentDir,
				scope.sessionId,
				message.id,
				body,
			);
			const record = await scope.warm.waitFor(key, signal, target);
			const facts = record?.facts.slice(0, 2) ?? [];
			if (facts.length > 0) notes.set(edit.entryId, facts.join("; "));
		}),
	);
	return notes;
}

/** 等待当前预热规划把任务登记进 warm 槽位，配合 signal 避免外部取消时阻塞。 */
export async function awaitPlanning(
	planning: Promise<void>,
	signal: AbortSignal,
): Promise<void> {
	if (signal.aborted) return;
	let onAbort: (() => void) | undefined;
	try {
		await Promise.race([
			planning,
			new Promise<void>((resolve) => {
				onAbort = () => resolve();
				signal.addEventListener("abort", onAbort, { once: true });
			}),
		]);
	} finally {
		if (onAbort !== undefined) signal.removeEventListener("abort", onAbort);
	}
}
