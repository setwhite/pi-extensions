import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	ExtensionAPI,
	ExtensionContext,
	SessionBoundaryDraft,
} from "@earendil-works/pi-coding-agent";
import { historyTokens, reachedWatermark } from "../plan/index.ts";
import { commitPrewarm } from "../prewarm/index.ts";
import { recordUsage, usable } from "./artifact.ts";
import { detailsOf } from "./details.ts";
import { writeOffloadPages } from "./offload.ts";
import { preflight } from "./preflight.ts";
import { waitForPrewarm } from "./prewarm.ts";
import { project } from "./project.ts";
import { clearStatus, notifyWriteFailure } from "./status.ts";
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

	if (ctx.signal?.aborted === true) {
		state.skips += 1;
		return undefined;
	}
	try {
		await commitPrewarm(artifact, config);
	} catch (error) {
		state.controller?.abortAll();
		notifyWriteFailure(ctx, error);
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
			plan,
		);
	} catch (error) {
		notifyWriteFailure(ctx, error);
		return undefined;
	}
	const entries: SessionBoundaryDraft[] = plan.edits.map((edit) => {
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
		firstKeptEntryId: plan.firstKeptEntryId,
		details: detailsOf(previous, ours, artifact, written.pages),
		usage: artifact.usage?.usage,
	});

	recordUsage(pi, state, artifact);
	state.skips = 0;
	clearStatus(ctx);
	return { entries };
}
