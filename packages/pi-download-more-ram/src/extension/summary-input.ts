import type { CompactionPlan } from "../compaction/index.ts";
import type { SummaryRecord, TranscriptMessage } from "../summary/index.ts";
import { pageKey } from "./archive.ts";
import { type BranchMessage, estimateTokens } from "./branch.ts";
import { groupContent, phaseGroup } from "./prewarm-plan.ts";
import type { SessionScope } from "./scope.ts";

/** 用户指定的重点放最前：分块拼接顺序不变，它永远在提示词开头。 */
export function withFocus(
	messages: readonly TranscriptMessage[],
	focus: string | undefined,
): TranscriptMessage[] {
	const trimmed = focus?.trim() ?? "";
	if (trimmed === "") return [...messages];
	const text = `Focus: ${trimmed}`;
	return [{ role: "user", text, tokens: estimateTokens(text) }, ...messages];
}

/**
 * 复用已 ready 的预热产物：只有阶段前缀整段落在摘要候选里才采用，
 * 否则那两段事实没进这次的冷页，不能进摘要。
 */
export async function previousRecords(
	scope: SessionScope,
	candidates: readonly BranchMessage[],
): Promise<SummaryRecord[]> {
	const group = phaseGroup(candidates, scope.config.prewarm.phaseMinTokens);
	const first = group[0];
	if (first === undefined) return [];
	const record = scope.warm.record(
		await pageKey(first.id, groupContent(group)),
	);
	return record === undefined ? [] : [record];
}

/** 热区里被换掉的工具输出用它自己的预热事实做一句摘要。 */
export async function notesFor(
	scope: SessionScope,
	edits: CompactionPlan["edits"],
	byId: ReadonlyMap<string, BranchMessage>,
): Promise<Map<string, string>> {
	const notes = new Map<string, string>();
	for (const edit of edits) {
		const message = byId.get(edit.entryId);
		if (message === undefined) continue;
		const record = scope.warm.record(
			await pageKey(message.id, message.content),
		);
		const facts = record?.facts.slice(0, 2) ?? [];
		if (facts.length > 0) notes.set(edit.entryId, facts.join("; "));
	}
	return notes;
}
