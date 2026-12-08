import type {
	ExtensionContext,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";
import { reachedWatermark } from "../compaction/index.ts";
import { historyOf, readBranch } from "./branch.ts";
import { commit } from "./commit.ts";
import { lineOf } from "./line.ts";
import { type Binding, stale } from "./scope.ts";

/**
 * session_before_compact 的分流：
 * - 未到本扩展的水位线（只判阈值触发）：cancel，交回 pi 等下一轮。
 * - 手动 /compact、超窗重试或已达线：走本扩展管线，focus 进摘要提示词。
 * - 任何非 draft 结果（切不出计划、整链失败、冷却、熔断）都返回 undefined：
 *   cancel 会让 pi 抛 Compaction cancelled，把原生兜底一并吃掉。
 * - 超窗重试是 pi 中断回合后的恢复路径，cancel 一下就是既不压缩也不重试，必须放行。
 */
export async function compact(
	binding: Binding,
	ctx: ExtensionContext,
	event: SessionBeforeCompactEvent,
): Promise<SessionBeforeCompactResult | undefined> {
	const scope = binding.scope;
	// 只有阈值压缩归本扩展：超窗重试与手动 /compact 都不看水位线。
	const threshold = event.reason === "threshold";
	// 配置坏了就没有水位线可算：阈值压缩先挡住，其余交回 pi 自己处理。
	if (scope === undefined) return threshold ? { cancel: true } : undefined;
	const generation = binding.generation;
	const line = lineOf(binding, ctx);
	const { messages, previousSummary } = readBranch(
		ctx.sessionManager.getBranch(),
		{ archiveNotice: scope.config.guidance.archiveNotice },
	);
	const manual = event.reason === "manual";
	const input = {
		config: scope.config,
		entries: historyOf(messages),
		contextWindow: line.contextWindow,
		usageTokens: line.usageTokens,
	};
	// 只在未达生效水位线时拦下 pi 的阈值压缩；手动 /compact 由用户决定，不看水位线。
	if (threshold && !reachedWatermark(input)) return { cancel: true };

	const outcome = await commit({
		scope,
		messages,
		previousSummary,
		contextWindow: line.contextWindow,
		usageTokens: line.usageTokens,
		focus: event.customInstructions,
		manual,
		// pi 1.8.0 session_before_compact 无法提交 context_edit，禁止热区卸载。
		allowContextEdits: false,
		// 宿主取消这次压缩（用户中断、切分支）就一起停掉后台请求。
		signal: AbortSignal.any([scope.signal, event.signal]),
	});
	if (stale(binding, generation)) return { cancel: true };
	if (outcome.kind === "draft") {
		return {
			compaction: {
				summary: outcome.draft.summary,
				firstKeptEntryId: outcome.draft.firstKeptEntryId,
				tokensBefore: event.preparation.tokensBefore,
				details: outcome.draft.details,
				// 后台摘要的花费记进会话统计：宿主只认 extension 交上来的 usage。
				...(outcome.reply === undefined ? {} : { usage: outcome.reply.usage }),
			},
		};
	}
	if (outcome.kind === "notice") ctx.ui.notify(outcome.message, "warning");
	return undefined;
}
