import type {
	ExtensionContext,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";
import type { CompactionInput } from "../prewarm/index.ts";
import { commitArtifact } from "./artifact.ts";
import { fromPrepared } from "./details.ts";
import { preflight } from "./preflight.ts";
import { reportPrewarm, waitForCoverage } from "./prewarm.ts";
import { snapshot } from "./project.ts";
import { log } from "./status.ts";
import type { State, WiringOptions } from "./types.ts";

export async function compact(
	state: State,
	ctx: ExtensionContext,
	event: SessionBeforeCompactEvent,
	options: WiringOptions,
): Promise<SessionBeforeCompactResult | undefined> {
	reportPrewarm(state, ctx);
	const config = state.config;
	if (config?.watermark.enabled !== true) return undefined;
	const manual = event.reason === "manual";
	const takeover = manual
		? config.compaction.takeoverManual
		: config.compaction.takeoverAuto;
	if (!takeover) return undefined;

	const skip = (reason?: string) => {
		if (state.skips >= config.compaction.maxSkips) return undefined;
		state.skips += 1;
		if (reason) log(ctx, config, "warn", `${reason}; skipped compaction`);
		return { cancel: true };
	};

	const current = snapshot(ctx, config, state);
	if (!current) return undefined;
	if (event.signal.aborted) return { cancel: true };
	let artifact: CompactionInput | undefined;
	if (options.prepared) {
		artifact = fromPrepared(current, options.prepared(ctx));
	} else if (manual) {
		const result = await waitForCoverage(
			state,
			ctx,
			options,
			current,
			event.signal,
		);
		if (event.signal.aborted || result.kind === "aborted")
			return { cancel: true };
		if (result.kind === "timeout") return skip("prewarm timed out");
		if (result.kind === "none") return skip("no messages to archive");
		if (result.kind === "ready") artifact = result.artifact;
	} else if (current.key) {
		artifact = state.controller?.readyFor(current.key);
	}
	if (!artifact) return skip();
	const checked = preflight(current, artifact, manual ? "manual" : "auto");
	if (checked.kind === "skip") return skip(checked.message);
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
