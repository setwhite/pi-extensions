import {
	convertToLlm,
	type ExtensionContext,
	type TurnEndEvent,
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
	state.attempt = undefined;
	discardPrewarm(state);
}

export function discardPrewarm(state: State): void {
	state.controller?.abortAll();
	state.controller = undefined;
}

function closeAuto(
	state: State,
	ctx: ExtensionContext,
	config: Snapshot["config"],
	text: string,
): void {
	if (state.closed) return;
	state.closed = true;
	state.attempt = undefined;
	discardPrewarm(state);
	notifyWarning(ctx, text, config);
}

function ensureController(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
): PrewarmController {
	state.controller ??= new PrewarmController({
		...options.prewarm,
		stream:
			options.prewarm?.stream ??
			((model, context, streamOptions) =>
				ctx.modelRegistry.streamSimple(model, context, streamOptions)),
	});
	return state.controller;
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
	_event: TurnEndEvent,
	options: WiringOptions,
	current: Snapshot,
): Promise<void> {
	if (state.closed || !current.key || !current.cycle) return;
	if (
		state.attempt?.cycle === current.cycle &&
		state.attempt.key === current.key
	)
		return;
	await launch(state, ctx, options, current, true, _event.context.llmMessages);
}

async function launch(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
	current: Snapshot,
	closeOnFailure: boolean,
	messages?: PrewarmJob["messages"],
	recordAttempt = true,
): Promise<boolean> {
	const { key, cycle, entries, config } = current;
	const model = ctx.model;
	if (!key || !cycle || !model) return false;
	const cutIndex = triggerCutIndex(
		entries,
		config,
		current.contextWindow,
		current.history,
	);
	const job = await prepareJob(current, ctx, options, cutIndex, messages);
	if (!job) return false;
	const controller = ensureController(state, ctx, options);
	if (recordAttempt) state.attempt = { cycle, key, cutIndex: job.cutIndex };
	notifyProgress(ctx, `Preparing ${jobLabel(job)}…`, config);
	const promise = controller.start(job, {
		onRetry: (retry) =>
			notifyProgress(
				ctx,
				`Retry ${retry.attempt}/${retry.retries} in ${retry.delayMs / 1000}s: ${retry.reason}`,
				config,
			),
	});
	void promise.then((result) => {
		if (state.controller !== controller) return;
		if (result.kind === "ready") {
			notifyProgress(
				ctx,
				`${pageCount(result.artifact.commit.pages.length)} ready`,
				config,
			);
		} else if (result.kind === "failed" && closeOnFailure) {
			closeAuto(
				state,
				ctx,
				config,
				`auto compaction disabled for this session (retries exhausted: ${result.message})`,
			);
		}
	});
	return true;
}

async function prepareJob(
	current: Snapshot,
	ctx: ExtensionContext,
	options: WiringOptions,
	cutIndex: number,
	source?: PrewarmJob["messages"],
): Promise<PrewarmJob | undefined> {
	const { key, cycle, branch, config } = current;
	const model = ctx.model;
	if (!key || !cycle || !model) return;
	try {
		const cold = uncoveredEntries(current, cutIndex);
		if (!cold.length) return;
		const messages = source?.length
			? source
			: (convertToLlm(current.messages) as PrewarmJob["messages"]);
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
			lastChange: cold.findLast((entry) => entry.confirmedChange)
				?.confirmedChange,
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

/** 到水位线时等待同一轮压缩结束。Esc 会中止并关闭本会话自动压缩。 */
export async function waitForCompaction(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
	current: Snapshot,
	signal: AbortSignal | undefined,
	{
		manual = false,
		messages,
	}: { manual?: boolean; messages?: PrewarmJob["messages"] } = {},
): Promise<Coverage> {
	const { key, cycle, config } = current;
	if (!key || !cycle) return { kind: "none" };
	if (!manual && state.closed) return { kind: "none" };

	const controller = ensureController(state, ctx, options);
	let active = controller;
	const matching = state.attempt?.cycle === cycle && state.attempt.key === key;
	if (!matching) {
		if (manual) {
			const ready = controller.readyFor(key);
			if (ready) return { kind: "ready", artifact: ready };
			if (!controller.hasInflight(key)) {
				discardPrewarm(state);
				active = ensureController(state, ctx, options);
				if (
					!(await launch(
						state,
						ctx,
						options,
						current,
						!manual,
						messages,
						!manual,
					))
				)
					return { kind: "none" };
			}
		} else {
			if (state.attempt && state.attempt.cycle === cycle)
				return { kind: "none" };
			if (!(await launch(state, ctx, options, current, true, messages)))
				return { kind: "none" };
		}
	} else if (manual && !controller.hasInflight(key)) {
		const ready = controller.readyFor(key);
		if (ready) return { kind: "ready", artifact: ready };
		discardPrewarm(state);
		active = ensureController(state, ctx, options);
		if (!(await launch(state, ctx, options, current, false, messages, false)))
			return { kind: "none" };
	}
	const currentKey = key;
	if (active.hasInflight(currentKey)) {
		notifyProgress(ctx, "Waiting for compaction… · Esc to cancel", config);
	}

	const esc = new AbortController();
	const unsubscribe =
		ctx.mode === "tui" && typeof ctx.ui.onTerminalInput === "function"
			? ctx.ui.onTerminalInput((data) => {
					if (isEscape(data)) esc.abort();
					return undefined;
				})
			: undefined;
	const combined = signal ? AbortSignal.any([signal, esc.signal]) : esc.signal;
	let result: PrewarmWait;
	try {
		result = await active.wait(currentKey, combined);
	} finally {
		unsubscribe?.();
	}
	if (result.kind === "ready")
		return { kind: "ready", artifact: result.artifact };
	if (result.kind === "aborted") {
		active.abortAll();
		if (esc.signal.aborted && !manual) {
			closeAuto(
				state,
				ctx,
				config,
				"auto compaction disabled for this session (cancelled with Esc)",
			);
		}
		return { kind: "aborted" };
	}
	if (result.kind === "none") return { kind: "none" };
	// failed：后台失败已在结果回调里关闭会话；手动失败只提示这一次。
	if (!manual) {
		if (!state.closed)
			closeAuto(
				state,
				ctx,
				config,
				`auto compaction disabled for this session (retries exhausted: ${result.message})`,
			);
	} else {
		notifyWarning(ctx, `manual compaction failed: ${result.message}`, config);
	}
	active.abortAll();
	return { kind: "none" };
}
