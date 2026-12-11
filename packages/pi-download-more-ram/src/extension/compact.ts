import type {
	ExtensionAPI,
	ExtensionContext,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { commitArtifact, recordUsage, usable } from "./artifact.ts";
import { detailsOf } from "./details.ts";
import { preflight } from "./preflight.ts";
import { readyPrewarm } from "./prewarm.ts";
import { projectBranch } from "./project.ts";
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

	const { branch, view } = projectBranch(ctx, config);
	const artifact = options.prepared?.(ctx) ?? readyPrewarm(state, ctx, branch);
	if (!usable(artifact)) return skipCompaction(state, config);
	const checked = preflight({
		config,
		branch,
		view,
		artifact,
		contextWindow,
		usageTokens: usage?.tokens ?? null,
		manual: event.reason === "manual",
		allowOffload: false,
	});
	if (checked.kind === "cancel") return { cancel: true };
	if (checked.kind === "skip") return skipCompaction(state, config);
	const { plan, previous, ours, summary } = checked;

	if (event.signal.aborted) return { cancel: true };
	if (!(await commitArtifact(state, ctx, config, artifact))) {
		return { cancel: true };
	}
	recordUsage(pi, state, artifact);
	state.skips = 0;
	return {
		cancel: true,
		compaction: {
			summary,
			firstKeptEntryId: plan.firstKeptEntryId,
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
