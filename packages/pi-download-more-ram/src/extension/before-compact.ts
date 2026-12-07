import type {
	ExtensionContext,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";
import { planCompaction, reachedWatermark } from "../compaction/index.ts";
import { historyOf, readBranch } from "./branch.ts";
import { commit } from "./commit.ts";
import { lineOf } from "./line.ts";
import { type Binding, stale } from "./scope.ts";

/**
 * session_before_compact 的分流：
 * - 未到本扩展的水位线（只在自动触发时判）：cancel，交回 pi 等下一轮。
 * - 切不出计划（整段历史都落在热区）：返回 undefined，让 pi 原生压缩兜底，
 *   否则一条超大工具输出就能把压缩永久卡死；auto 与 manual 共用这一条。
 * - 手动 /compact 或已达线且有计划：走本扩展管线，focus 进摘要提示词。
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
	const input = {
		config: scope.config,
		entries: historyOf(messages),
		contextWindow: line.contextWindow,
		usageTokens: line.usageTokens,
	};
	// 只在未达生效水位线时拦下 pi 的自动压缩；手动 /compact 由用户决定，不看水位线。
	if (!manual && !reachedWatermark(input)) return { cancel: true };
	// 切不出切点（整段历史都落在热区）：本扩展产不出草稿。
	// auto 与 manual 同一条规则——让位给 pi 原生压缩，不拿 cancel 堵住兜底。
	const plan = manual ? { ...input, manual: true } : input;
	if (planCompaction(plan) === undefined) return undefined;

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
