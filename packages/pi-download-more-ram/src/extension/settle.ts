import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { reachedWatermark } from "../plan/index.ts";
import type { CompactionInput, PrewarmWait } from "../prewarm/index.ts";
import { commitArtifact } from "./artifact.ts";
import { fromPrepared } from "./details.ts";
import { preflight } from "./preflight.ts";
import { discardPrewarm } from "./prewarm.ts";
import { snapshot } from "./project.ts";
import { log, setStatus } from "./status.ts";
import type { State, WiringOptions } from "./types.ts";

export async function settle(
	state: State,
	ctx: ExtensionContext,
	event: AgentBeforeSettleEvent,
	options: WiringOptions,
	escapeSignal: AbortSignal | undefined,
): Promise<AgentBeforeSettleEventResult | undefined> {
	const config = state.config;
	if (config?.watermark.enabled !== true || event.outcome !== "completed")
		return undefined;
	const hostSignal = ctx.signal;
	const signal =
		escapeSignal && hostSignal
			? AbortSignal.any([escapeSignal, hostSignal])
			: (escapeSignal ?? hostSignal);

	const current = snapshot(ctx, config);
	if (
		!current ||
		!reachedWatermark(config, current.contextWindow, current.history)
	)
		return undefined;

	let artifact: CompactionInput | undefined;
	let waited: PrewarmWait | undefined;
	if (options.prepared && !signal?.aborted) {
		artifact = fromPrepared(current, options.prepared(ctx));
	} else if (!signal?.aborted && current.key !== undefined) {
		const { controller } = state;
		const { key } = current;
		if (controller?.hasInflight(key))
			setStatus(
				ctx,
				escapeSignal
					? "Waiting for archive… · Esc to skip"
					: "Waiting for archive…",
			);

		waited = controller
			? await controller.wait(key, config.prewarm.waitMs, signal)
			: { kind: "none" };
		// 切换会话后，本次等待不能更新新会话的状态行或跳过次数。
		if (controller !== state.controller) return undefined;
		setStatus(ctx);
		if (waited.kind === "ready") artifact = waited.artifact;
	}
	if (signal?.aborted) {
		discardPrewarm(state, ctx);
		state.skips += 1;
		return undefined;
	}
	if (!artifact) {
		if (waited?.kind === "timeout")
			log(ctx, config, "warn", "prewarm timed out; skipped compaction");
		else if (waited?.kind === "none")
			log(ctx, config, "warn", "no prewarmed directory; skipped compaction");
		if (options.prepared === undefined) state.skips += 1;
		return undefined;
	}
	const checked = preflight(current, artifact, "settle");
	if (checked.kind !== "ready") {
		if (checked.kind === "skip") {
			log(ctx, config, "warn", `${checked.message}; skipped compaction`);
			state.skips += 1;
		}
		return undefined;
	}
	const result = await commitArtifact(state, ctx, options, checked);
	if (!result) return undefined;
	// 宿主保存边界草稿时不发 session_compact。
	discardPrewarm(state, ctx);
	return {
		entries: [...result.edits, { type: "compaction", ...result.compaction }],
	};
}
