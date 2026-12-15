import {
	convertToLlm,
	type ExtensionContext,
	type TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { coldCutIndex, effectiveWatermark } from "../plan/index.ts";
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
	state.readyNotice = undefined;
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
	if (cut === undefined) return;
	const controller = ensureController(state, ctx, options);
	if (controller.hasInflight(key)) return;
	try {
		const base = controller.readyFor(key);
		const cold = uncoveredEntries(current, cut, base?.coveredTo);
		if (cold.length === 0) return;
		const messages = turnMessages ?? convertToLlm(current.messages);
		if (!messages.length) return;
		cold.sort((a, b) => a.rawIndex - b.rawIndex);

		const target = base?.commit.target ?? pageTarget(config, ctx, options);
		const latest = prewarmDirectory(branch, base);
		const {
			pages: fresh,
			replaced,
			coldToolFiles,
			referencedToolKeys,
		} = await planPrewarmPages(
			cold,
			latest.pages,
			target,
			config,
			base?.commit.pages,
		);
		const tools = await collectPrewarmTools(entries, target, config);
		const newToolCount = tools.filter(
			(item) => latest.toolHints?.[item.key] === undefined,
		).length;
		// 未搬运的待写页一起渲染，整批共享 Base。已搬运时只有尾页变化才需重建索引。
		const rebuild = base && (replaced || !base.commit.indexes);
		const previous = rebuild
			? {
					...prewarmDirectory(branch, undefined),
					memory: latest.memory,
					toolHints: latest.toolHints,
				}
			: latest;
		const retained = rebuild ? base.commit.pages : [];
		const pages = [...(replaced ? retained.slice(0, -1) : retained), ...fresh];
		if (
			(!pages.length && !tools.length) ||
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
			coldToolFiles,
			referencedToolKeys,
			previous,
			target,
			config,
		});
		void running.then((result) => {
			if (state.controller !== controller || signal?.aborted) return;
			if (result.kind === "ready" && turnMessages) {
				state.readyNotice = {
					pages: result.artifact.commit.pages.length,
					tools: Object.keys(result.artifact.toolHints ?? {}).length,
				};
			}
			// 在此处统一报告，收尾可能尚未开始等待，也可能已超时。
			if (result.kind === "failed") {
				log(ctx, config, "warn", `prewarm failed: ${result.message}`);
			}
		});
		return { pages: fresh.length, tools: newToolCount };
	} catch (error) {
		log(ctx, config, "warn", `prewarm setup failed: ${messageOf(error)}`);
	}
}
