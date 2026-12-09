import type {
	ExtensionAPI,
	ExtensionContext,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { inheritSummary } from "../directory/index.ts";
import { estimateTokens } from "../pages/index.ts";
import { planCompaction } from "../plan/index.ts";
import { commitPrewarm } from "../prewarm/index.ts";
import { recordUsage, usable } from "./artifact.ts";
import {
	detailsOf,
	isOurs,
	latestCompaction,
	pointerTokens,
} from "./details.ts";
import { readyPrewarm } from "./prewarm.ts";
import { project } from "./project.ts";
import { messageOf } from "./text.ts";
import type { State, WiringOptions } from "./types.ts";

export async function compact(
	state: State,
	ctx: ExtensionContext,
	event: SessionBeforeCompactEvent,
	options: WiringOptions,
	pi: ExtensionAPI,
): Promise<SessionBeforeCompactResult | undefined> {
	const config = state.config;
	if (config?.watermark.enabled !== true) return undefined;
	const takeover =
		event.reason === "manual"
			? config.compaction.takeoverManual
			: config.compaction.takeoverAuto;
	if (!takeover) return undefined;

	const usage = ctx.getContextUsage();
	const contextWindow = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (contextWindow === undefined || contextWindow <= 0) return undefined;

	const branch = ctx.sessionManager.getBranch();
	const view = project(branch, ctx.sessionManager.buildSessionProjection());
	const artifact = options.prepared?.(ctx) ?? readyPrewarm(state, ctx, branch);
	if (!usable(artifact)) return skipCompaction(state, config);
	const previous = latestCompaction(branch);
	const ours = isOurs(previous);
	const summary =
		artifact.summary ??
		inheritSummary(
			previous === undefined ? undefined : { summary: previous.summary, ours },
			artifact.groups,
			config.prompt,
		);
	const plan = planCompaction({
		config,
		entries: view.entries,
		contextWindow,
		usageTokens: usage?.tokens ?? null,
		summaryTokens: estimateTokens(summary),
		pointerTokens: pointerTokens(config),
		manual: event.reason === "manual",
		allowOffload: false,
	});
	if (plan.kind !== "plan") {
		return plan.kind === "skip"
			? skipCompaction(state, config)
			: { cancel: true };
	}
	if (!branch.some((entry) => entry.id === plan.plan.firstKeptEntryId)) {
		return skipCompaction(state, config);
	}
	const firstKept = view.byId.get(plan.plan.firstKeptEntryId);
	if (
		artifact.coveredTo !== undefined &&
		firstKept !== undefined &&
		firstKept.rawIndex > artifact.coveredTo
	) {
		return skipCompaction(state, config);
	}

	if (event.signal.aborted) return { cancel: true };
	try {
		await commitPrewarm(artifact, config);
	} catch (error) {
		state.controller?.abortAll();
		ctx.ui.notify(
			`pi-download-more-ram: failed to write a page: ${messageOf(error)}`,
			"error",
		);
		return { cancel: true };
	}
	recordUsage(pi, state, artifact);
	state.skips = 0;
	return {
		cancel: true,
		compaction: {
			summary,
			firstKeptEntryId: plan.plan.firstKeptEntryId,
			tokensBefore: event.preparation.tokensBefore,
			details: detailsOf(previous, ours, artifact, []),
			usage: artifact.usage?.usage,
		},
	};
}

export function skipCompaction(
	state: State,
	config: Config,
): SessionBeforeCompactResult | undefined {
	if (state.skips >= config.compaction.maxSkips) return undefined;
	state.skips += 1;
	return { cancel: true };
}
