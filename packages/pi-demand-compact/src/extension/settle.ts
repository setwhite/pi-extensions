import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	ExtensionContext,
	TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { toolPath } from "../pages/index.ts";
import { planToolOffload, reachedWatermark } from "../plan/index.ts";
import type { CompactionInput, PrewarmWait } from "../prewarm/index.ts";
import { cleanupExpired, commitArtifact } from "./artifact.ts";
import { fromPrepared } from "./details.ts";
import { estimatePointerTokens, writeToolOffloads } from "./offload.ts";
import { pageTarget } from "./paths.ts";
import { preflight } from "./preflight.ts";
import {
	discardPrewarm,
	reportPrewarm,
	triggerPrewarm,
	waitForCoverage,
} from "./prewarm.ts";
import { snapshot } from "./project.ts";
import {
	formatTokens,
	log,
	notifyProgress,
	notifyWriteFailure,
	toolCount,
} from "./status.ts";
import { toolInputKey } from "./tools.ts";
import type { State, WiringOptions } from "./types.ts";

export async function settle(
	state: State,
	ctx: ExtensionContext,
	event: AgentBeforeSettleEvent | TurnEndEvent,
	options: WiringOptions,
	escapeSignal?: AbortSignal,
): Promise<AgentBeforeSettleEventResult | undefined> {
	reportPrewarm(state, ctx);
	const config = state.config;
	if (
		!config?.watermark.enabled ||
		event.outcome !== "completed" ||
		(event.type === "agent_before_settle" && state.turnLeaf !== undefined) ||
		event.entries.some(
			(entry) => entry.type === "compaction" || entry.type === "context_edit",
		)
	)
		return undefined;
	const hostSignal = ctx.signal;
	const signal =
		escapeSignal && hostSignal
			? AbortSignal.any([escapeSignal, hostSignal])
			: (escapeSignal ?? hostSignal);

	const current = snapshot(ctx, config, state);
	if (!current) return undefined;
	if (!reachedWatermark(config, current.contextWindow, current.history)) {
		if (event.type === "turn_end")
			await triggerPrewarm(state, ctx, event, options, current);
		return undefined;
	}
	if (event.type === "turn_end")
		state.turnLeaf = ctx.sessionManager.getLeafId();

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
		let hintWait: PrewarmWait | undefined;
		const { controller } = state;
		const { key } = current;
		if (controller && key && controller.hasInflight(key) && !signal?.aborted) {
			const byId = new Map(current.entries.map((entry) => [entry.id, entry]));
			const keys = new Set(
				level1.edits.flatMap((edit) =>
					edit.direction === "input"
						? (byId.get(edit.entryId)?.oversizedInputs ?? []).map((input) =>
								toolInputKey(edit.entryId, input.id),
							)
						: [edit.entryId],
				),
			);
			// 一级只等本批编辑尚缺的提示，不补发预热，也不等无关的目录刷新。
			if (controller.hasInflight(key, keys)) {
				notifyProgress(
					ctx,
					signal
						? "Waiting for tool hints… · Esc to skip"
						: "Waiting for tool hints…",
					config,
				);
				hintWait = await controller.wait(key, config.prewarm.waitMs, signal);
				if (controller !== state.controller) return undefined;
				reportPrewarm(state, ctx);
				if (hintWait.kind === "timeout")
					log(
						ctx,
						config,
						"warn",
						"tool hints timed out; using available hints and local descriptions",
					);
			}
		}
		if (hintWait?.kind === "aborted" || signal?.aborted) {
			discardPrewarm(state);
			state.skips += 1;
			return undefined;
		}
		const toolHints = key ? controller?.readyFor(key)?.toolHints : undefined;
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
				return { entries: [...event.entries, ...edits] };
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
	} else if (!signal?.aborted && event.type === "turn_end") {
		waited = await waitForCoverage(state, ctx, options, current, signal, event);
		// 切换会话已清空本轮标记，旧请求不能作废新会话的预热。
		if (state.turnLeaf === undefined) return undefined;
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
		reportPrewarm(state, ctx);
	}
	if (waited?.kind === "ready") artifact = waited.artifact;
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
		entries: [
			...event.entries,
			...result.edits,
			{ type: "compaction", ...result.compaction },
		],
	};
}
