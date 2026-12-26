import type {
	ExtensionContext,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
} from "@earendil-works/pi-coding-agent";
import { commitArtifact } from "./artifact.ts";
import { preflight } from "./preflight.ts";
import { closeAuto, guardEscape, waitForCompaction } from "./prewarm.ts";
import { snapshot } from "./project.ts";
import { notifyWarning } from "./status.ts";
import type { State } from "./types.ts";

export async function compact(
	state: State,
	ctx: ExtensionContext,
	event: SessionBeforeCompactEvent,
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
	// Returning undefined here would let Pi issue a second model request.
	const cancel = (reason: string) => {
		if (manual)
			notifyWarning(
				ctx,
				`${reason}. Use /compact with instructions for native compaction.`,
				config,
			);
		return { cancel: true as const };
	};
	if (event.signal.aborted) return { cancel: true };
	if (state.closed || !state.controller) return cancel("No active prewarm");
	const current = snapshot(ctx, config, state);
	if (!current) return cancel("No valid session snapshot");
	const guard = guardEscape(ctx, event.signal);
	try {
		const result = await waitForCompaction(state, ctx, current, guard);
		if (event.signal.aborted || result.kind === "aborted")
			return { cancel: true };
		if (guard.signal.aborted) {
			if (guard.esc.aborted)
				closeAuto(
					state,
					ctx,
					config,
					"auto compaction disabled for this session (cancelled with Esc)",
				);
			return { cancel: true };
		}
		if (result.kind !== "ready") return cancel("No matching prewarm");
		const checked = preflight(current, result.artifact, manual);
		if (checked.kind !== "ready")
			return cancel(
				checked.kind === "skip" ? checked.message : "Below watermark",
			);
		if (guard.signal.aborted) {
			if (guard.esc.aborted)
				closeAuto(
					state,
					ctx,
					config,
					"auto compaction disabled for this session (cancelled with Esc)",
				);
			return { cancel: true };
		}
		const committed = await commitArtifact(state, ctx, checked, guard.signal);
		if (guard.signal.aborted) {
			if (guard.esc.aborted)
				closeAuto(
					state,
					ctx,
					config,
					"auto compaction disabled for this session (cancelled with Esc)",
				);
			return { cancel: true };
		}
		if (!committed || event.signal.aborted) return { cancel: true };
		if (!manual) state.justCompacted = true;
		return {
			compaction: {
				...committed,
				firstKeptEntryId: committed.firstKeptEntryId as unknown as string,
				tokensBefore: event.preparation.tokensBefore,
			},
		};
	} finally {
		guard.dispose();
	}
}
