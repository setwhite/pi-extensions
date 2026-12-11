import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { historyTokens, reachedWatermark } from "../plan/index.ts";
import { commitArtifact, usable } from "./artifact.ts";
import { detailsOf } from "./details.ts";
import { writeOffloadPages } from "./offload.ts";
import { preflight } from "./preflight.ts";
import { waitForPrewarm } from "./prewarm.ts";
import { projectBranch } from "./project.ts";
import { clearStatus, notifyWriteFailure } from "./status.ts";
import type { State, WiringOptions } from "./types.ts";

export async function settle(
	state: State,
	ctx: ExtensionContext,
	event: AgentBeforeSettleEvent,
	options: WiringOptions,
	escapeSignal: AbortSignal | undefined,
): Promise<AgentBeforeSettleEventResult | undefined> {
	const config = state.config;
	if (config?.watermark.enabled !== true || event.outcome !== "completed")
		return undefined;
	const hostSignal = ctx.signal;
	const signal =
		escapeSignal && hostSignal
			? AbortSignal.any([escapeSignal, hostSignal])
			: (escapeSignal ?? hostSignal);

	const usage = ctx.getContextUsage();
	const contextWindow = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (contextWindow === undefined || contextWindow <= 0) return undefined;

	const { branch, view } = projectBranch(ctx, config);
	const history = historyTokens(view.entries, usage?.tokens ?? null);
	if (!reachedWatermark(config, contextWindow, history)) return undefined;

	const artifact = signal?.aborted
		? undefined
		: (options.prepared?.(ctx) ??
			(await waitForPrewarm(state, ctx, options, config, branch, signal)));
	if (signal?.aborted) {
		// 晚到的预热结果不能再用已取消用户轮的上下文更新状态。
		state.controller?.abortAll();
		state.controller = undefined;
		state.skips += 1;
		clearStatus(ctx);
		return undefined;
	}
	if (!usable(artifact)) {
		if (options.prepared === undefined) state.skips += 1;
		return undefined;
	}
	const checked = preflight({
		config,
		branch,
		view,
		artifact,
		contextWindow,
		usageTokens: usage?.tokens ?? null,
	});
	if (checked.kind !== "ready") {
		if (checked.kind === "skip") state.skips += 1;
		return undefined;
	}
	const { plan, previous, ours, summary } = checked;

	if (!(await commitArtifact(state, ctx, config, artifact))) return undefined;
	let written: Awaited<ReturnType<typeof writeOffloadPages>>;
	try {
		written = await writeOffloadPages(
			config,
			ctx,
			options,
			view,
			artifact,
			plan,
		);
	} catch (error) {
		notifyWriteFailure(ctx, error);
		return undefined;
	}
	written.edits.push({
		type: "compaction",
		summary,
		firstKeptEntryId: plan.firstKeptEntryId,
		details: detailsOf(previous, ours, artifact, written.pages),
		usage: artifact.usage?.usage,
	});

	// 宿主保存边界草稿时不发 session_compact，不能再把已提交的文件当成待写文件。
	state.controller?.abortAll();
	state.skips = 0;
	clearStatus(ctx);
	return { entries: written.edits };
}
