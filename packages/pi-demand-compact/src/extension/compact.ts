import type {
	ExtensionContext,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";
import { commitArtifact } from "./artifact.ts";
import { preflight } from "./preflight.ts";
import { waitForCompaction } from "./prewarm.ts";
import { snapshot } from "./project.ts";
import { log } from "./status.ts";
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
	if (
		event.reason === "overflow" ||
		event.willRetry ||
		event.customInstructions?.trim()
	)
		return;
	if (event.signal.aborted) return { cancel: true };
	if (!manual && state.closed) return undefined;

	const current = snapshot(ctx, config, state);
	if (!current) return undefined;
	const result = await waitForCompaction(
		state,
		ctx,
		options,
		current,
		event.signal,
		{ manual },
	);
	if (event.signal.aborted || result.kind === "aborted")
		return { cancel: true };
	if (result.kind !== "ready") return undefined;
	const checked = preflight(current, result.artifact, manual);
	if (checked.kind === "skip")
		log(ctx, config, "warn", `${checked.message}; using native compaction`);
	if (checked.kind !== "ready") return undefined;
	const committed = await commitArtifact(state, ctx, checked);
	if (event.signal.aborted) return { cancel: true };
	if (!committed) return undefined;
	if (!manual) state.justCompacted = true;
	return {
		compaction: {
			...committed,
			firstKeptEntryId: committed.firstKeptEntryId as unknown as string,
			tokensBefore: event.preparation.tokensBefore,
		},
	};
}
