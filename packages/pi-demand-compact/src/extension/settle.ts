import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	ExtensionContext,
	TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { effectiveWatermark, triggerThreshold } from "../plan/index.ts";
import { commitArtifact } from "./artifact.ts";
import { preflight } from "./preflight.ts";
import {
	discardPrewarm,
	resetPrewarm,
	triggerPrewarm,
	waitForCompaction,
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
	const window = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (usage?.tokens != null && window !== undefined) {
		if (usage.tokens < triggerThreshold(config, window)) return undefined;
	}
	const current = snapshot(ctx, config, state, usage);
	if (!current) return undefined;

	const watermark = effectiveWatermark(config, current.contextWindow);
	if (current.history < watermark) {
		if (event.type === "turn_end" && !state.closed) {
			await triggerPrewarm(state, ctx, event, options, current);
		}
		return undefined;
	}
	if (state.closed) return undefined;
	if (event.type === "turn_end")
		state.turnLeaf = ctx.sessionManager.getLeafId();
	if (signal?.aborted) {
		discardPrewarm(state);
		return undefined;
	}

	const result = await waitForCompaction(state, ctx, options, current, signal, {
		manual: false,
		messages: event.type === "turn_end" ? event.context.llmMessages : undefined,
	});
	if (result.kind === "aborted" || signal?.aborted) return undefined;
	if (result.kind !== "ready") return undefined;

	const checked = preflight(current, result.artifact);
	if (checked.kind !== "ready") {
		if (checked.kind === "skip")
			log(ctx, config, "warn", `${checked.message}; skipped compaction`);
		return undefined;
	}
	const compaction = await commitArtifact(state, ctx, checked);
	if (!compaction || signal?.aborted || state.config !== config)
		return undefined;
	state.projectionCache = undefined;
	resetPrewarm(state);
	return {
		entries: [...event.entries, { type: "compaction", ...compaction }],
	};
}
