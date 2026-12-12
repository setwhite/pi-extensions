import type {
	ExtensionContext,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { commitArtifact } from "./artifact.ts";
import { fromPrepared } from "./details.ts";
import { preflight } from "./preflight.ts";
import { snapshot } from "./project.ts";
import type { State, WiringOptions } from "./types.ts";

export async function compact(
	state: State,
	ctx: ExtensionContext,
	event: SessionBeforeCompactEvent,
	options: WiringOptions,
): Promise<SessionBeforeCompactResult | undefined> {
	const config = state.config;
	if (config?.watermark.enabled !== true) return undefined;
	const manual = event.reason === "manual";
	const takeover = manual
		? config.compaction.takeoverManual
		: config.compaction.takeoverAuto;
	if (!takeover) return undefined;

	const current = snapshot(ctx, config);
	if (!current) return undefined;
	const artifact = options.prepared
		? fromPrepared(current, options.prepared(ctx))
		: current.key === undefined
			? undefined
			: state.controller?.readyFor(current.key);
	if (!artifact) return skipCompaction(state, config);
	const checked = preflight(current, artifact, manual ? "manual" : "auto");
	if (checked.kind === "skip") return skipCompaction(state, config);
	if (checked.kind === "below" || event.signal.aborted) return { cancel: true };

	const result = await commitArtifact(state, ctx, options, checked);
	if (!result) return { cancel: true };
	return {
		compaction: {
			...result.compaction,
			tokensBefore: event.preparation.tokensBefore,
		},
	};
}

function skipCompaction(
	state: State,
	config: Config,
): SessionBeforeCompactResult | undefined {
	if (state.skips >= config.compaction.maxSkips) return undefined;
	state.skips += 1;
	return { cancel: true };
}
