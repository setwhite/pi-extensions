import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	ExtensionContext,
	TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { reachedWatermark } from "../plan/index.ts";
import type { CompactionInput, PrewarmWait } from "../prewarm/index.ts";
import { commitArtifact } from "./artifact.ts";
import { fromPrepared } from "./details.ts";
import { preflight } from "./preflight.ts";
import {
	discardPrewarm,
	reportPrewarm,
	triggerPrewarm,
	waitForCoverage,
} from "./prewarm.ts";
import { snapshot } from "./project.ts";
import { log, notifyProgress } from "./status.ts";
import type { State, WiringOptions } from "./types.ts";

export async function settle(
	state: State,
	ctx: ExtensionContext,
	event: AgentBeforeSettleEvent | TurnEndEvent,
	options: WiringOptions,
	escapeSignal?: AbortSignal,
): Promise<AgentBeforeSettleEventResult | undefined> {
	reportPrewarm(state, ctx);
	const config = state.config;
	if (
		!config?.watermark.enabled ||
		event.outcome !== "completed" ||
		(event.type === "agent_before_settle" && state.turnLeaf !== undefined) ||
		event.entries.some(
			(entry) => entry.type === "compaction" || entry.type === "context_edit",
		)
	)
		return undefined;
	const hostSignal = ctx.signal;
	const signal =
		escapeSignal && hostSignal
			? AbortSignal.any([escapeSignal, hostSignal])
			: (escapeSignal ?? hostSignal);

	const current = snapshot(ctx, config, state);
	if (!current) return undefined;
	if (!reachedWatermark(config, current.contextWindow, current.history)) {
		if (event.type === "turn_end")
			await triggerPrewarm(state, ctx, event, options, current);
		return undefined;
	}
	if (event.type === "turn_end")
		state.turnLeaf = ctx.sessionManager.getLeafId();

	let artifact: CompactionInput | undefined;
	let waited: PrewarmWait | undefined;
	if (options.prepared && !signal?.aborted) {
		artifact = fromPrepared(current, options.prepared(ctx));
	} else if (!signal?.aborted && event.type === "turn_end") {
		waited = await waitForCoverage(state, ctx, options, current, signal, event);
		// 切换会话已清空本轮标记，旧请求不能作废新会话的预热。
		if (state.turnLeaf === undefined) return undefined;
	} else if (!signal?.aborted && current.key !== undefined) {
		const { controller } = state;
		const { key } = current;
		if (controller?.hasInflight(key))
			notifyProgress(
				ctx,
				escapeSignal
					? "Waiting for archive… · Esc to skip"
					: "Waiting for archive…",
				config,
			);

		waited = controller
			? await controller.wait(key, config.prewarm.waitMs, signal)
			: { kind: "none" };
		// 切换会话后，本次等待不能更新新会话的跳过次数。
		if (controller !== state.controller) return undefined;
		reportPrewarm(state, ctx);
	}
	if (waited?.kind === "ready") artifact = waited.artifact;
	if (signal?.aborted) {
		discardPrewarm(state);
		state.skips += 1;
		return undefined;
	}
	if (!artifact) {
		if (waited?.kind === "timeout")
			log(ctx, config, "warn", "prewarm timed out; skipped compaction");
		else if (waited?.kind === "none")
			log(ctx, config, "warn", "no prewarmed directory; skipped compaction");
		if (options.prepared === undefined) state.skips += 1;
		return undefined;
	}
	const checked = preflight(current, artifact);
	if (checked.kind !== "ready") {
		if (checked.kind === "skip") {
			log(ctx, config, "warn", `${checked.message}; skipped compaction`);
			state.skips += 1;
		}
		return undefined;
	}
	const compaction = await commitArtifact(state, ctx, checked);
	if (!compaction) return undefined;
	// 宿主保存边界草稿时不发 session_compact。
	state.projectionCache = undefined;
	discardPrewarm(state);
	return {
		entries: [...event.entries, { type: "compaction", ...compaction }],
	};
}
