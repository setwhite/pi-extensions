import {
	convertToLlm,
	type ExtensionContext,
	type TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import {
	coldCutIndex,
	effectiveWatermark,
	reachedWatermark,
} from "../plan/index.ts";
import { PrewarmController, type PrewarmWait } from "../prewarm/index.ts";
import { prewarmDirectory } from "./details.ts";
import { planPrewarmPages } from "./page.ts";
import { pageTarget } from "./paths.ts";
import { type Snapshot, uncoveredEntries } from "./project.ts";
import { log, notifyProgress, pageCount, toolCount } from "./status.ts";
import { messageOf } from "./text.ts";
import { collectPrewarmTools } from "./tools.ts";
import type { State, WiringOptions } from "./types.ts";

export function discardPrewarm(state: State): void {
	state.controller?.abortAll();
	state.controller = undefined;
	state.prewarmReport = undefined;
	state.readyNotice = undefined;
}

// SDK 可直接 dispose 会话而不发 session_shutdown。只在宿主事件中用当次 ctx 报告。
export function reportPrewarm(state: State, ctx: ExtensionContext): void {
	const { config, prewarmReport } = state;
	if (!config || !prewarmReport) return;
	state.prewarmReport = undefined;
	if ("message" in prewarmReport) {
		log(ctx, config, "warn", `prewarm failed: ${prewarmReport.message}`);
		return;
	}
	const { pages, pageHits, tools, toolHits, overBudget } = prewarmReport;
	const coverage = `page hints ${pageHits}/${pages}, tool hints ${toolHits}/${tools}`;
	if ((pages && !pageHits) || (tools && !toolHits)) {
		log(
			ctx,
			config,
			"warn",
			`prewarm returned no usable hints for a list: ${coverage}`,
		);
	}
	log(
		ctx,
		config,
		"debug",
		`prewarm: ${coverage}, memory facts over budget: ${overBudget}`,
	);
}

function ensureController(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
) {
	state.controller ??= new PrewarmController({
		...options.prewarm,
		stream:
			options.prewarm?.stream ??
			((model, context, streamOptions) =>
				ctx.modelRegistry.streamSimple(model, context, streamOptions)),
	});
	return state.controller;
}

export async function triggerPrewarm(
	state: State,
	ctx: ExtensionContext,
	event: TurnEndEvent,
	options: WiringOptions,
	current: Snapshot,
): Promise<void> {
	const { config } = current;
	const signal = ctx.signal;
	const messages = event.context.llmMessages;
	if (!current.key || signal?.aborted || options.prepared || !messages.length)
		return;

	const { contextWindow, history } = current;
	const watermark = effectiveWatermark(config, contextWindow);
	const rawLead =
		config.prewarm.leadTokens > 0
			? config.prewarm.leadTokens
			: config.hotZone.tokens;
	const lead = Math.min(rawLead, Math.floor(watermark / 2));
	if (history < watermark - lead) return;

	const preparing = await startPrewarm(
		state,
		ctx,
		options,
		current,
		signal,
		messages,
	);
	if (signal?.aborted) return;
	const progress: string[] = [];
	if (state.readyNotice !== undefined) {
		const { pages, tools } = state.readyNotice;
		progress.push(
			pages > 0 ? `${pageCount(pages)} ready` : `${toolCount(tools)} ready`,
		);
		state.readyNotice = undefined;
	}
	if (preparing) {
		const label =
			preparing.pages > 0 && preparing.tools > 0
				? `${pageCount(preparing.pages)}, ${toolCount(preparing.tools)}`
				: preparing.pages > 0
					? pageCount(preparing.pages)
					: toolCount(preparing.tools);
		progress.push(`Preparing ${label}…`);
	}
	if (progress.length) notifyProgress(ctx, progress.join(" · "), config);
}

/** 到线和手动压缩都先等在途请求，再在同一截止时间内补齐新冷页。 */
export async function waitForCoverage(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
	current: Snapshot,
	signal: AbortSignal | undefined,
	turn?: TurnEndEvent,
): Promise<PrewarmWait> {
	const { key, config } = current;
	if (!key) return { kind: "none" };
	const controller = ensureController(state, ctx, options);
	const deadline = performance.now() + config.prewarm.waitMs;
	let notified = false;
	const wait = async (): Promise<PrewarmWait> => {
		if (!notified && controller.hasInflight(key)) {
			notifyProgress(
				ctx,
				turn && signal
					? "Waiting for archive… · Esc to stop"
					: "Waiting for archive…",
				config,
			);
			notified = true;
		}
		const remaining = Math.max(0, deadline - performance.now());
		const result = await controller.wait(key, remaining, signal);
		if (state.controller !== controller) return { kind: "aborted" };
		reportPrewarm(state, ctx);
		return result;
	};

	if (controller.hasInflight(key)) {
		const pending = await wait();
		if (pending.kind !== "ready") return pending;
	}
	// 在途请求可能始于更早的 turn。沿用它的待写页，只为缺口再整理一次。
	await startPrewarm(
		state,
		ctx,
		options,
		current,
		signal,
		turn?.context.llmMessages,
	);
	if (state.controller !== controller || signal?.aborted)
		return { kind: "aborted" };
	return wait();
}

async function startPrewarm(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
	current: Snapshot,
	signal: AbortSignal | undefined,
	turnMessages?: TurnEndEvent["context"]["llmMessages"],
): Promise<{ pages: number; tools: number } | undefined> {
	const { key, entries, branch, config } = current;
	const model = ctx.model;
	if (!key || !model || signal?.aborted) return;
	const cut = coldCutIndex(entries, config.hotZone.tokens);
	const controller = ensureController(state, ctx, options);
	if (controller.hasInflight(key)) return;
	try {
		const base = controller.readyFor(key);
		const cold =
			cut === undefined ? [] : uncoveredEntries(current, cut, base?.coveredTo);
		// 只在后台为新工具单独请求。收尾和手动压缩不为提示再开一轮。
		if (
			!cold.length &&
			(!turnMessages ||
				reachedWatermark(config, current.contextWindow, current.history))
		)
			return;
		const tools = collectPrewarmTools(entries, config);
		if (!cold.length && !tools.some((item) => !base?.toolKeys.has(item.key)))
			return;
		const messages = turnMessages ?? convertToLlm(current.messages);
		if (!messages.length) return;
		cold.sort((a, b) => a.rawIndex - b.rawIndex);

		const target = base?.commit.target ?? pageTarget(config, ctx, options);
		const latest = prewarmDirectory(branch, base);
		const planned = cold.length
			? await planPrewarmPages(cold, latest, target, config)
			: undefined;
		const fresh = planned?.pages ?? [];
		const newToolCount = tools.filter(
			(item) => latest.toolHints?.[item.key] === undefined,
		).length;
		// 重建只从已提交的目录出发。保留的待写页仍引用上批工具文件。
		const rebuild =
			base &&
			(planned?.replaced ||
				base.commit.pages.some((page) => page.retryHint) ||
				(fresh.length > 0 && !base.commit.indexes));
		const previous = rebuild
			? {
					...prewarmDirectory(branch, undefined),
					memory: latest.memory,
					toolHints: latest.toolHints,
					toolFiles: latest.toolFiles,
				}
			: latest;
		const retained = rebuild ? base.commit.pages : [];
		const kept = planned?.replaced ? retained.slice(0, -1) : retained;
		const pages = [...kept, ...fresh];
		if (
			(!fresh.length && !newToolCount) ||
			signal?.aborted ||
			state.controller !== controller
		)
			return;
		const running = controller.start({
			key,
			messages,
			model,
			sessionId: target.sessionId,
			pages,
			tools,
			applyToolHints:
				planned &&
				(async (hints) => [...kept, ...(await planned.applyToolHints(hints))]),
			coldToolFiles: [
				...(rebuild ? (base.commit.tools ?? []) : []),
				...(planned?.coldToolFiles ?? []),
			],
			referencedToolKeys: planned?.referencedToolKeys,
			previous,
			target,
			config,
		});
		void running.then((result) => {
			if (state.controller !== controller || signal?.aborted) return;
			if (result.kind === "ready") {
				state.prewarmReport = result.artifact.stats;
				const { pages, toolHits } = result.artifact.stats;
				if (turnMessages && (pages || toolHits)) {
					state.readyNotice = {
						pages: pages ? result.artifact.commit.pages.length : 0,
						tools: toolHits,
					};
				}
			} else if (result.kind === "failed") {
				state.prewarmReport = result;
			}
		});
		return { pages: fresh.length, tools: newToolCount };
	} catch (error) {
		log(ctx, config, "warn", `prewarm setup failed: ${messageOf(error)}`);
	}
}
