import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { toolPath } from "../pages/index.ts";
import { planToolOffload, reachedWatermark } from "../plan/index.ts";
import type { CompactionInput, PrewarmWait } from "../prewarm/index.ts";
import { cleanupExpired, commitArtifact } from "./artifact.ts";
import { fromPrepared } from "./details.ts";
import { estimatePointerTokens, writeToolOffloads } from "./offload.ts";
import { pageTarget } from "./paths.ts";
import { preflight } from "./preflight.ts";
import { discardPrewarm } from "./prewarm.ts";
import { snapshot } from "./project.ts";
import {
	formatTokens,
	log,
	notifyProgress,
	notifyWriteFailure,
	toolCount,
} from "./status.ts";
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

	const current = snapshot(ctx, config, state);
	if (
		!current ||
		!reachedWatermark(config, current.contextWindow, current.history)
	)
		return undefined;

	// 一级降级：只换出冷区大工具输入输出；够降就停，完整保留全部对话。
	const target = pageTarget(config, ctx, options);
	const level1 =
		!options.prepared && config.tools.enabled
			? planToolOffload({
					config,
					entries: current.entries,
					contextWindow: current.contextWindow,
					usageTokens: current.history,
					pointerTokens: estimatePointerTokens(
						config,
						toolPath(target, "tool", "00000000"),
					),
				})
			: undefined;

	if (level1) {
		if (signal?.aborted) {
			discardPrewarm(state);
			state.skips += 1;
			return undefined;
		}
		let toolHints: Readonly<Record<string, string>> | undefined;
		if (current.key !== undefined) {
			const { controller } = state;
			if (controller?.hasInflight(current.key)) {
				notifyProgress(
					ctx,
					escapeSignal
						? "Waiting for archive… · Esc to skip"
						: "Waiting for archive…",
					config,
				);
				const waited = await controller.wait(
					current.key,
					config.prewarm.waitMs,
					signal,
				);
				if (controller !== state.controller) return undefined;
				if (signal?.aborted || waited.kind === "aborted") {
					discardPrewarm(state);
					state.skips += 1;
					return undefined;
				}
				if (waited.kind === "ready") toolHints = waited.artifact.toolHints;
			} else {
				toolHints = controller?.readyFor(current.key)?.toolHints;
			}
		}
		try {
			const { edits, toolFiles } = await writeToolOffloads(
				ctx,
				options,
				current,
				level1.edits,
				toolHints,
			);
			if (edits.length > 0) {
				if (config.pages.retentionDays > 0) {
					await cleanupExpired(ctx, config, target, undefined, toolFiles);
				}
				state.skips = 0;
				state.projectionCache = undefined;
				state.settleNotice = `Offloaded ${toolCount(edits.length)} · freed ${formatTokens(level1.freedTokens)}`;
				discardPrewarm(state);
				return { entries: edits };
			}
		} catch (error) {
			discardPrewarm(state);
			notifyWriteFailure(ctx, error);
			return undefined;
		}
	}

	let artifact: CompactionInput | undefined;
	let waited: PrewarmWait | undefined;
	if (options.prepared && !signal?.aborted) {
		artifact = fromPrepared(current, options.prepared(ctx));
	} else if (!signal?.aborted && current.key !== undefined) {
		const { controller } = state;
		const { key } = current;
		if (controller?.hasInflight(key))
			notifyProgress(
				ctx,
				escapeSignal
					? "Waiting for archive… · Esc to skip"
					: "Waiting for archive…",
				config,
			);

		waited = controller
			? await controller.wait(key, config.prewarm.waitMs, signal)
			: { kind: "none" };
		// 切换会话后，本次等待不能更新新会话的跳过次数。
		if (controller !== state.controller) return undefined;
		if (waited.kind === "ready") artifact = waited.artifact;
	}
	if (signal?.aborted) {
		discardPrewarm(state);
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
	state.projectionCache = undefined;
	discardPrewarm(state);
	return {
		entries: [...result.edits, { type: "compaction", ...result.compaction }],
	};
}
