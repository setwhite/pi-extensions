import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	ExtensionAPI,
	ExtensionContext,
	SessionBoundaryDraft,
} from "@earendil-works/pi-coding-agent";
import { inheritSummary } from "../directory/index.ts";
import { estimateTokens } from "../pages/index.ts";
import {
	historyTokens,
	planCompaction,
	reachedWatermark,
} from "../plan/index.ts";
import { commitPrewarm } from "../prewarm/index.ts";
import { recordUsage, usable } from "./artifact.ts";
import {
	detailsOf,
	isOurs,
	latestCompaction,
	pointerTokens,
} from "./details.ts";
import { writeOffloadPages } from "./offload.ts";
import { waitForPrewarm } from "./prewarm.ts";
import { project } from "./project.ts";
import { clearStatus } from "./status.ts";
import { messageOf } from "./text.ts";
import type { State, WiringOptions } from "./types.ts";

export async function settle(
	state: State,
	ctx: ExtensionContext,
	event: AgentBeforeSettleEvent,
	options: WiringOptions,
	pi: ExtensionAPI,
): Promise<AgentBeforeSettleEventResult | undefined> {
	const config = state.config;
	if (config?.watermark.enabled !== true) return undefined;
	if (event.outcome !== "completed") return undefined;

	const usage = ctx.getContextUsage();
	const contextWindow = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (contextWindow === undefined || contextWindow <= 0) return undefined;

	const branch = ctx.sessionManager.getBranch();
	const view = project(branch, ctx.sessionManager.buildSessionProjection());
	const history = historyTokens(view.entries, usage?.tokens ?? null);
	if (!reachedWatermark(config, contextWindow, history)) return undefined;

	const artifact =
		options.prepared?.(ctx) ??
		(await waitForPrewarm(state, ctx, options, config, branch));
	if (!usable(artifact)) {
		if (options.prepared === undefined) state.skips += 1;
		return undefined;
	}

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
	});
	if (plan.kind !== "plan") {
		if (plan.kind === "skip") state.skips += 1;
		return undefined;
	}
	if (!branch.some((entry) => entry.id === plan.plan.firstKeptEntryId)) {
		state.skips += 1;
		return undefined;
	}
	const firstKept = view.byId.get(plan.plan.firstKeptEntryId);
	if (
		artifact.coveredTo !== undefined &&
		firstKept !== undefined &&
		firstKept.rawIndex > artifact.coveredTo
	) {
		state.skips += 1;
		return undefined;
	}

	if (ctx.signal?.aborted === true) {
		state.skips += 1;
		return undefined;
	}
	try {
		await commitPrewarm(artifact, config);
	} catch (error) {
		state.controller?.abortAll();
		ctx.ui.notify(
			`pi-download-more-ram: failed to write a page: ${messageOf(error)}`,
			"error",
		);
		return undefined;
	}
	let written: Awaited<ReturnType<typeof writeOffloadPages>>;
	try {
		written = await writeOffloadPages(
			config,
			ctx,
			options,
			view,
			artifact,
			plan.plan,
		);
	} catch (error) {
		ctx.ui.notify(
			`pi-download-more-ram: failed to write a page: ${messageOf(error)}`,
			"error",
		);
		return undefined;
	}
	const entries: SessionBoundaryDraft[] = plan.plan.edits.map((edit) => {
		const replacement = written.replacements.get(edit.entryId) ?? "";
		return {
			type: "context_edit",
			targetId: edit.entryId,
			replacement: { content: [{ type: "text", text: replacement }] },
		};
	});
	entries.push({
		type: "compaction",
		summary,
		firstKeptEntryId: plan.plan.firstKeptEntryId,
		details: detailsOf(previous, ours, artifact, written.pages),
		usage: artifact.usage?.usage,
	});

	recordUsage(pi, state, artifact);
	state.skips = 0;
	clearStatus(ctx);
	return { entries };
}
