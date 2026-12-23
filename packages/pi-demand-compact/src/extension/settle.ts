import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	ExtensionContext,
	TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { reachedWatermark } from "../plan/index.ts";
import type { CompactionInput } from "../prewarm/index.ts";
import { commitArtifact } from "./artifact.ts";
import { fromPrepared } from "./details.ts";
import { preflight } from "./preflight.ts";
import {
	discardPrewarm,
	prewarmThreshold,
	reportPrewarm,
	resetPrewarm,
	triggerPrewarm,
	waitForCoverage,
} from "./prewarm.ts";
import { snapshot } from "./project.ts";
import { log } from "./status.ts";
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

	const usage = ctx.getContextUsage();
	if (
		usage?.tokens != null &&
		usage.tokens < prewarmThreshold(config, usage.contextWindow)
	)
		return;
	const current = snapshot(ctx, config, state, usage);
	if (!current) return undefined;
	if (!reachedWatermark(config, current.contextWindow, current.history)) {
		if (
			event.type === "turn_end" &&
			current.history >= prewarmThreshold(config, current.contextWindow)
		)
			await triggerPrewarm(state, ctx, event, options, current);
		return undefined;
	}
	if (event.type === "turn_end")
		state.turnLeaf = ctx.sessionManager.getLeafId();

	let artifact: CompactionInput | undefined;
	if (signal?.aborted) {
		discardPrewarm(state);
		return;
	}
	if (options.prepared) {
		artifact = fromPrepared(current, options.prepared(ctx));
	} else if (event.type === "turn_end" || state.controller || current.frozen) {
		const result = await waitForCoverage(
			state,
			ctx,
			options,
			current,
			signal,
			event.type === "turn_end"
				? event
				: { type: event.type, canSkip: !!escapeSignal },
		);
		if (result.kind === "aborted" || signal?.aborted) return;
		if (result.kind === "ready") artifact = result.artifact;
	}
	if (!artifact) {
		if (!options.prepared)
			log(ctx, config, "warn", "no prewarmed directory; skipped compaction");
		return;
	}
	const checked = preflight(current, artifact);
	if (checked.kind !== "ready") {
		if (checked.kind === "skip")
			log(ctx, config, "warn", `${checked.message}; skipped compaction`);
		return;
	}
	const compaction = await commitArtifact(state, ctx, checked);
	if (!compaction || signal?.aborted || state.config !== config)
		return undefined;
	// 宿主保存边界草稿时不发 session_compact。
	state.projectionCache = undefined;
	resetPrewarm(state);
	return {
		entries: [...event.entries, { type: "compaction", ...compaction }],
	};
}
