import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { CompactionDraft } from "../compaction/index.ts";
import { readBranch } from "./branch.ts";
import { commit } from "./commit.ts";
import type { BoundaryDraft } from "./host.ts";
import { lineOf } from "./line.ts";
import { type Binding, stale } from "./scope.ts";

/** 一条 compaction 边界 draft：先写热区的 context_edit，再写压缩本身。 */
function draftsOf(draft: CompactionDraft): BoundaryDraft[] {
	const edits: BoundaryDraft[] = draft.contextEdits.map((edit) => ({
		type: "context_edit",
		targetId: edit.targetId,
		replacement: { content: [{ type: "text", text: edit.replacement }] },
	}));
	return [
		...edits,
		{
			type: "compaction",
			summary: draft.summary,
			firstKeptEntryId: draft.firstKeptEntryId,
			details: draft.details,
		},
	];
}

/** agent_before_settle：达线才返回 draft；低于水位线返回 undefined，零改动。 */
export async function handleBeforeSettle(
	binding: Binding,
	ctx: ExtensionContext,
): Promise<{ entries: BoundaryDraft[] } | undefined> {
	const scope = binding.scope;
	if (scope === undefined) return undefined;
	const generation = binding.generation;
	const line = lineOf(binding, ctx);
	const { messages, previousSummary } = readBranch(
		ctx.sessionManager.getBranch(),
		{ archiveNotice: scope.config.guidance.archiveNotice },
	);
	const outcome = await commit({
		scope,
		messages,
		previousSummary,
		contextWindow: line.contextWindow,
		usageTokens: line.usageTokens,
	});
	// 等模型时 ctx 被 reload / switch / shutdown 换掉了：不回写、不通知。
	if (stale(binding, generation)) return undefined;
	if (outcome.kind === "draft") {
		const reply = outcome.reply;
		if (reply !== undefined) {
			binding.host.appendUsage({
				kind: "pi-download-more-ram",
				provider: reply.provider,
				model: reply.model,
				usage: reply.usage,
			});
		}
		return { entries: draftsOf(outcome.draft) };
	}
	if (outcome.kind === "notice") ctx.ui.notify(outcome.message, "warning");
	return undefined;
}
