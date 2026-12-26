import type {
	ExtensionContext,
	TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { triggerCutIndex } from "../plan/index.ts";
import {
	PrewarmController,
	type PrewarmJob,
	type PrewarmResult,
	type PrewarmWait,
} from "../prewarm/index.ts";
import { prewarmDirectory } from "./details.ts";
import { planPrewarmPages } from "./page.ts";
import { pageTarget } from "./paths.ts";
import { type Snapshot, uncoveredEntries } from "./project.ts";
import {
	log,
	notifyProgress,
	notifyWarning,
	pageCount,
	toolCount,
} from "./status.ts";
import { messageOf } from "./text.ts";
import { collectPrewarmTools } from "./tools.ts";
import type { State, WiringOptions } from "./types.ts";

export type Coverage =
	| { kind: "ready"; artifact: PrewarmResult }
	| { kind: "none" | "aborted" };

export function resetPrewarm(state: State): void {
	state.attemptedCycle = undefined;
	discardPrewarm(state);
}

export function discardPrewarm(state: State): void {
	state.controller?.abortAll();
	state.controller = undefined;
}

export function closeAuto(
	state: State,
	ctx: ExtensionContext,
	config: Snapshot["config"],
	text: string,
): void {
	if (state.closed) return;
	state.closed = true;
	discardPrewarm(state);
	notifyWarning(ctx, text, config);
}

function jobLabel(job: PrewarmJob): string {
	const pages = pageCount(job.pages.length);
	const tools = job.tools ?? [];
	return tools.length ? `${pages}, ${toolCount(tools.length)}` : pages;
}

/** 到水位线减热区时启动一次后台压缩。 */
export async function triggerPrewarm(
	state: State,
	ctx: ExtensionContext,
	event: TurnEndEvent,
	options: WiringOptions,
	current: Snapshot,
): Promise<void> {
	const { key, cycle, entries, config } = current;
	if (
		state.closed ||
		!key ||
		!cycle ||
		!ctx.model ||
		state.attemptedCycle === cycle
	)
		return;
	// Reserve before async preparation. An edit invalidates the result, not the budget.
	discardPrewarm(state);
	state.attemptedCycle = cycle;
	const controller = new PrewarmController({
		...options.prewarm,
		stream:
			options.prewarm?.stream ??
			((model, context, streamOptions) =>
				ctx.modelRegistry.streamSimple(model, context, streamOptions)),
	});
	state.controller = controller;
	const cutIndex = triggerCutIndex(
		entries,
		config,
		current.contextWindow,
		current.history,
	);
	const job = await prepareJob(
		current,
		ctx,
		options,
		cutIndex,
		event.context.llmMessages,
	);
	if (state.controller !== controller) return;
	if (!job || ctx.signal?.aborted) {
		// No request left the process. A later complete turn may supply the first safe cut.
		resetPrewarm(state);
		return;
	}
	notifyProgress(ctx, `Preparing ${jobLabel(job)}…`, config);
	void controller.start(job).then((result) => {
		if (state.controller !== controller) return;
		if (result.kind === "ready") {
			notifyProgress(
				ctx,
				`${pageCount(result.artifact.commit.pages.length)} ready`,
				config,
			);
		} else if (result.kind === "failed") {
			closeAuto(
				state,
				ctx,
				config,
				`auto compaction disabled for this session (${result.message})`,
			);
		}
	});
}

async function prepareJob(
	current: Snapshot,
	ctx: ExtensionContext,
	options: WiringOptions,
	cutIndex: number,
	messages: PrewarmJob["messages"],
): Promise<PrewarmJob | undefined> {
	const { key, cycle, branch, config } = current;
	const model = ctx.model;
	if (!key || !cycle || !model) return;
	try {
		const cold = uncoveredEntries(current, cutIndex);
		if (!cold.length) return;
		if (!messages.length) return;
		cold.sort((a, b) => a.rawIndex - b.rawIndex);
		const target = pageTarget(config, ctx, options);
		const previous = prewarmDirectory(branch);
		const planned = await planPrewarmPages(cold, previous, target, config);
		if (!planned.pages.length) return;
		const tools = collectPrewarmTools(cold, config);
		return {
			key,
			cycle,
			cutIndex,
			messages,
			model,
			sessionId: target.sessionId,
			previous,
			...planned,
			tools,
			target,
			config,
		};
	} catch (error) {
		log(ctx, config, "warn", `prewarm setup failed: ${messageOf(error)}`);
		return undefined;
	}
}

function isEscape(data: string): boolean {
	return (
		data === "\x1b" ||
		data === "\x1b[27;1;27~" ||
		(data.startsWith("\x1b[") &&
			/^27(?::\d*)?(?::\d+)?(?:;(?:1|65|129|193))?(?::[12])?u$/.test(
				data.slice(2),
			))
	);
}

export { isEscape };

export interface EscapeGuard {
	/** 宿主要求取消或用户按 Esc 时触发。 */
	signal: AbortSignal;
	/** 仅记录 Esc 是否触发，用于区分取消来源。 */
	esc: AbortSignal;
	dispose(): void;
}

/** Esc 监听跨等待和落盘两个阶段常驻，调用方结束操作后再释放。 */
export function guardEscape(
	ctx: ExtensionContext,
	signal: AbortSignal | undefined,
): EscapeGuard {
	const esc = new AbortController();
	const unsubscribe =
		ctx.mode === "tui" && typeof ctx.ui.onTerminalInput === "function"
			? ctx.ui.onTerminalInput((data) => {
					if (isEscape(data)) esc.abort();
					return undefined;
				})
			: undefined;
	return {
		signal: signal ? AbortSignal.any([signal, esc.signal]) : esc.signal,
		esc: esc.signal,
		dispose: () => unsubscribe?.(),
	};
}

/** 到水位线时等待同一轮压缩结束。Esc 会中止并关闭本会话自动压缩。 */
export async function waitForCompaction(
	state: State,
	ctx: ExtensionContext,
	current: Snapshot,
	guard: EscapeGuard,
): Promise<Coverage> {
	const { key, config } = current;
	const active = state.controller;
	if (!key || !active || state.closed) return { kind: "none" };
	const ready = active.readyFor(key);
	if (ready) return { kind: "ready", artifact: ready };
	if (!active.hasInflight(key)) return { kind: "none" };
	notifyProgress(ctx, "Waiting for compaction… · Esc to cancel", config);
	const result: PrewarmWait = await active.wait(key, guard.signal);
	if (state.controller !== active) return { kind: "aborted" };
	if (result.kind === "ready") return result;
	if (result.kind === "aborted") {
		active.abortAll();
		if (guard.esc.aborted) {
			closeAuto(
				state,
				ctx,
				config,
				"auto compaction disabled for this session (cancelled with Esc)",
			);
		}
		return { kind: "aborted" };
	}

	return { kind: "none" };
}
