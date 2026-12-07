import type {
	ExtensionContext,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";
import { planCompaction } from "../compaction/index.ts";
import { historyOf, readBranch } from "./branch.ts";
import { commit } from "./commit.ts";
import { lineOf } from "./line.ts";
import { type Binding, stale } from "./scope.ts";

/**
 * session_before_compact 的分流：pi 自动触发且没到本扩展的水位线就 cancel，
 * 手动 /compact 或已达线时走本扩展管线，并把 focus 传进摘要提示词。
 */
export async function compact(
	binding: Binding,
	ctx: ExtensionContext,
	event: SessionBeforeCompactEvent,
): Promise<SessionBeforeCompactResult | undefined> {
	const scope = binding.scope;
	// 配置坏了就没有水位线可算：自动压缩先挡住，手动 /compact 交回 pi 自己处理。
	if (scope === undefined)
		return event.reason === "manual" ? undefined : { cancel: true };
	const generation = binding.generation;
	const line = lineOf(binding, ctx);
	const messages = readBranch(ctx.sessionManager.getBranch());
	const manual = event.reason === "manual";
	const planned = planCompaction({
		config: scope.config,
		entries: historyOf(messages),
		contextWindow: line.contextWindow,
		usageTokens: line.usageTokens,
	});
	if (!manual && planned === undefined) return { cancel: true };

	const outcome = await commit({
		scope,
		messages,
		contextWindow: line.contextWindow,
		usageTokens: line.usageTokens,
		focus: event.customInstructions,
		manual,
	});
	if (stale(binding, generation)) return { cancel: true };
	if (outcome.kind === "draft") {
		return {
			compaction: {
				summary: outcome.draft.summary,
				firstKeptEntryId: outcome.draft.firstKeptEntryId,
				tokensBefore: event.preparation.tokensBefore,
				details: outcome.draft.details,
			},
		};
	}
	if (outcome.kind === "notice") ctx.ui.notify(outcome.message, "warning");
	return { cancel: true };
}
