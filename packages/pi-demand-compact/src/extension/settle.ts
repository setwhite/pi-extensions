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
	closeAuto,
	discardPrewarm,
	guardEscape,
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
): Promise<AgentBeforeSettleEventResult | undefined> {
	const config = state.config;
	if (
		!config?.watermark.enabled ||
		!config.compaction.takeoverAuto ||
		state.closed ||
		event.outcome !== "completed" ||
		(event.type === "agent_before_settle" && state.turnLeaf !== undefined) ||
		event.entries.some(
			(entry) => entry.type === "compaction" || entry.type === "context_edit",
		)
	)
		return undefined;

	const signal = ctx.signal;
	const usage = ctx.getContextUsage();
	const window = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (usage?.tokens != null && window !== undefined) {
		// Once a request is reserved, growing the hot zone needs no history scan.
		if (
			usage.tokens < triggerThreshold(config, window) ||
			((state.controller || event.type === "agent_before_settle") &&
				usage.tokens < effectiveWatermark(config, window))
		) {
			state.justCompacted = false;
			return undefined;
		}
	}
	const current = snapshot(ctx, config, state, usage);
	if (!current) return undefined;

	const watermark = effectiveWatermark(config, current.contextWindow);
	if (state.justCompacted) {
		state.justCompacted = false;
		if (current.history >= watermark) {
			closeAuto(
				state,
				ctx,
				config,
				"auto compaction disabled for this session (context is still above the watermark after compaction)",
			);
			return undefined;
		}
	}
	if (current.history < triggerThreshold(config, current.contextWindow))
		return undefined;
	if (signal?.aborted) {
		discardPrewarm(state);
		return undefined;
	}
	if (current.fixedTokens >= watermark) {
		closeAuto(
			state,
			ctx,
			config,
			"auto compaction disabled for this session (fixed context reaches the watermark)",
		);
		return undefined;
	}
	// Only turn_end can cross the trigger, including a turn crossing both lines.
	if (event.type === "turn_end") {
		await triggerPrewarm(state, ctx, event, options, current);
		if (current.history >= watermark)
			state.turnLeaf = ctx.sessionManager.getLeafId();
	}
	if (current.history < watermark) return undefined;
	const guard = guardEscape(ctx, signal);
	try {
		const result = await waitForCompaction(state, ctx, current, guard);
		if (result.kind === "aborted" || guard.signal.aborted) {
			if (result.kind !== "aborted")
				cancelByEsc(state, ctx, config, guard.esc.aborted);
			return undefined;
		}
		if (result.kind !== "ready") return undefined;

		const checked = preflight(current, result.artifact);
		if (checked.kind !== "ready") {
			if (checked.kind === "skip")
				log(ctx, config, "warn", `${checked.message}; skipped compaction`);
			return undefined;
		}
		if (guard.signal.aborted) {
			cancelByEsc(state, ctx, config, guard.esc.aborted);
			return undefined;
		}
		const compaction = await commitArtifact(state, ctx, checked, guard.signal);
		if (guard.signal.aborted) {
			cancelByEsc(state, ctx, config, guard.esc.aborted);
			return undefined;
		}
		if (!compaction || state.config !== config) return undefined;
		state.projectionCache = undefined;
		state.justCompacted = true;
		discardPrewarm(state);
		return {
			entries: [...event.entries, { type: "compaction", ...compaction }],
		};
	} finally {
		guard.dispose();
	}
}

function cancelByEsc(
	state: State,
	ctx: ExtensionContext,
	config: NonNullable<State["config"]>,
	escaped: boolean,
): void {
	if (escaped) {
		closeAuto(
			state,
			ctx,
			config,
			"auto compaction disabled for this session (cancelled with Esc)",
		);
	} else {
		discardPrewarm(state);
	}
}
