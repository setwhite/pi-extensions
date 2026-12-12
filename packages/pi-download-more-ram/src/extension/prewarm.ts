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
import { type Snapshot, snapshot, uncoveredEntries } from "./project.ts";
import { log, pageCount, setStatus } from "./status.ts";
import { messageOf } from "./text.ts";
import type { State, WiringOptions } from "./types.ts";

export function discardPrewarm(state: State, ctx: ExtensionContext): void {
	state.controller?.abortAll();
	state.controller = undefined;
	setStatus(ctx);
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
): Promise<void> {
	const config = state.config;
	const signal = ctx.signal;
	const messages = event.context?.llmMessages;
	if (
		!config?.watermark.enabled ||
		signal?.aborted ||
		options.prepared ||
		!messages?.length
	)
		return;

	const current = snapshot(ctx, config);
	if (!current?.key) return;
	const { contextWindow, history } = current;
	if (
		history <
		effectiveWatermark(config, contextWindow) - config.hotZone.tokens
	)
		return;

	await startPrewarm(state, ctx, options, current, signal, messages);
}

export async function manualPrewarm(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
	current: Snapshot,
	signal: AbortSignal,
): Promise<PrewarmWait> {
	const { key, config } = current;
	if (!key) return { kind: "none" };
	const controller = ensureController(state, ctx, options);
	const deadline = performance.now() + config.prewarm.waitMs;
	const wait = async (): Promise<PrewarmWait> => {
		if (controller.hasInflight(key)) setStatus(ctx, "Waiting for archive…");
		const remaining = Math.max(0, deadline - performance.now());
		const result = await controller.wait(key, remaining, signal);
		if (state.controller !== controller) return { kind: "aborted" };
		setStatus(ctx);
		return result;
	};

	if (controller.hasInflight(key)) {
		const pending = await wait();
		if (pending.kind !== "ready") return pending;
	}
	// 在途请求可能始于更早的 turn。沿用它的待写页，只为缺口再整理一次。
	await startPrewarm(state, ctx, options, current, signal);
	if (state.controller !== controller || signal.aborted)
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
): Promise<void> {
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

		const previous = prewarmDirectory(branch, base);
		const target = pageTarget(config, ctx, options);
		const pages = await planPrewarmPages(cold, previous.pages, target, config);
		if (!pages.length || signal?.aborted || state.controller !== controller)
			return;
		const running = controller.start({
			key,
			messages,
			model,
			sessionId: target.sessionId,
			pages,
			previous,
			target,
			config,
		});
		setStatus(ctx, `Preparing ${pageCount(pages.length)}…`);
		void running.then((result) => {
			if (state.controller !== controller) return;
			const ready = controller.readyFor(key);
			setStatus(
				ctx,
				ready && ctx.mode === "tui" && !signal?.aborted
					? `${pageCount(ready.commit.pages.length)} ready`
					: undefined,
			);
			// 在此处统一报告，收尾可能尚未开始等待，也可能已超时。
			if (result.kind === "failed" && !signal?.aborted) {
				log(ctx, config, "warn", `prewarm failed: ${result.message}`);
			}
		});
	} catch (error) {
		log(ctx, config, "warn", `prewarm setup failed: ${messageOf(error)}`);
	}
}
