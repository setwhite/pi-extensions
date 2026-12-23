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

	// Pi must be able to recover immediately, and only Pi handles custom instructions.
	if (
		event.reason === "overflow" ||
		event.willRetry ||
		event.customInstructions?.trim()
	)
		return;
	if (event.signal.aborted) return { cancel: true };
	const current = snapshot(ctx, config, state);
	if (!current) return;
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
		if (result.kind === "ready") artifact = result.artifact;
	} else if (current.key) {
		artifact = state.controller?.readyFor(current.key);
	}
	if (!artifact) return;
	const checked = preflight(current, artifact, manual);
	if (checked.kind === "skip")
		log(ctx, config, "warn", `${checked.message}; using native compaction`);
	if (checked.kind !== "ready") return;
	const result = await commitArtifact(state, ctx, checked);
	if (event.signal.aborted) return { cancel: true };
	if (!result) return;
	return {
		compaction: {
			...result,
			tokensBefore: event.preparation.tokensBefore,
		},
	};
}
