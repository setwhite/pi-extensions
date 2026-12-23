import {
	convertToLlm,
	type ExtensionContext,
	type TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { coldCutIndex, effectiveWatermark } from "../plan/index.ts";
import {
	buildArchive,
	type CompactionInput,
	type PreviousDirectory,
	PrewarmController,
	type PrewarmJob,
	type PrewarmResult,
	type PrewarmWait,
} from "../prewarm/index.ts";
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
	const {
		pages,
		pageHits,
		tools,
		toolHits,
		stopReason,
		hasText,
		memoryFields,
		overBudget,
	} = prewarmReport.stats;
	const { input, output, cacheRead, cacheWrite } = prewarmReport.usage;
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
		`prewarm: ${coverage}; stop reason: ${stopReason}, text: ${hasText ? "yes" : "no"}, ` +
			`memory fields: ${memoryFields ?? "off"}, memory facts over budget: ${overBudget}; ` +
			`tokens in/out ${input}/${output}, cache read/write ${cacheRead}/${cacheWrite}`,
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

	const controller = ensureController(state, ctx, options);
	if (controller.hasInflight(current.key)) return;
	const job = await prepareJob({
		ctx,
		options,
		current,
		base: controller.readyFor(current.key),
		messages,
		background: true,
	});
	if (state.controller !== controller || signal?.aborted) return;
	if (job) launch(state, controller, job, signal, true);
	const progress: string[] = [];
	if (state.readyNotice !== undefined) {
		progress.push(`${pageCount(state.readyNotice)} ready`);
		state.readyNotice = undefined;
	}
	if (job) {
		const pages = pageCount(job.pages.length);
		const label = job.tools?.length
			? `${pages}, ${toolCount(job.tools.length)}`
			: pages;
		progress.push(`Preparing ${label}…`);
	}
	if (progress.length) notifyProgress(ctx, progress.join(" · "), config);
}

export function prewarmThreshold(
	config: Snapshot["config"],
	window: number,
): number {
	const watermark = effectiveWatermark(config, window);
	const lead = config.prewarm.leadTokens || config.hotZone.tokens;
	return watermark - Math.min(lead, Math.floor(watermark / 2));
}

type Coverage =
	| { kind: "ready"; artifact: CompactionInput }
	| { kind: "none" | "aborted" };

// A single deadline covers both the running request and any newly cold pages.
// On timeout, keep the actual transcripts searchable without inventing model usage.
export async function waitForCoverage(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
	current: Snapshot,
	signal: AbortSignal | undefined,
	event?: TurnEndEvent | { type: "agent_before_settle"; canSkip: boolean },
): Promise<Coverage> {
	const { key, config } = current;
	if (!key) return { kind: "none" };
	const controller = ensureController(state, ctx, options);
	const stale = () => state.controller !== controller || signal?.aborted;
	const deadline = performance.now() + config.prewarm.waitMs;
	let notified = false;
	const wait = async (): Promise<PrewarmWait> => {
		if (!notified && controller.hasInflight(key)) {
			const hint =
				event?.type === "turn_end" && signal
					? " · Esc to stop"
					: event?.type === "agent_before_settle" && event.canSkip
						? " · Esc to skip"
						: "";
			notifyProgress(ctx, `Waiting for archive…${hint}`, config);
			notified = true;
		}
		const result = await controller.wait(
			key,
			Math.max(0, deadline - performance.now()),
			signal,
		);
		if (stale()) return { kind: "aborted" };
		reportPrewarm(state, ctx);
		return result;
	};

	const pending = await wait();
	if (stale() || pending.kind === "aborted") return { kind: "aborted" };
	const messages =
		event?.type === "turn_end" ? event.context.llmMessages : undefined;
	const job = await prepareJob({
		ctx,
		options,
		current,
		base: controller.readyFor(key),
		messages,
	});
	if (stale()) return { kind: "aborted" };
	if (!job) {
		const ready = controller.readyFor(key);
		return ready ? { kind: "ready", artifact: ready } : { kind: "none" };
	}
	let reason = pending.kind;
	if (
		(pending.kind === "none" || pending.kind === "ready") &&
		performance.now() < deadline
	) {
		launch(state, controller, job, signal, false);
		const result = await wait();
		if (stale() || result.kind === "aborted") return { kind: "aborted" };
		if (result.kind === "ready") return result;
		reason = result.kind;
	}
	controller.abortAll();
	if (reason !== "failed")
		log(ctx, config, "warn", "prewarm timed out; using local page index");
	try {
		const artifact = await buildArchive(job);
		if (stale()) return { kind: "aborted" };
		return { kind: "ready", artifact: { ...artifact, usage: job.priorUsage } };
	} catch (error) {
		log(ctx, config, "warn", `local archive failed: ${messageOf(error)}`);
		return { kind: "none" };
	}
}

// 只在尾页变化、补提示或合并未搬运的目录时重建。保留的页继续引用原工具文件。
function pageBatch(
	branch: Snapshot["branch"],
	latest: PreviousDirectory,
	planned: Awaited<ReturnType<typeof planPrewarmPages>>,
) {
	const { replaced, ...batch } = planned;
	const pending = latest.pending;
	const rebuild =
		pending &&
		(replaced || pending.pages.some((page) => !page.hint) || !pending.indexes);
	if (!rebuild) {
		return { ...batch, previous: latest };
	}
	return {
		...batch,
		previous: {
			...prewarmDirectory(branch, undefined),
			memory: latest.memory,
			toolFiles: latest.toolFiles,
		},
		retainedPages: replaced ? pending.pages.slice(0, -1) : pending.pages,
		coldToolFiles: [...(pending.tools ?? []), ...batch.coldToolFiles],
	};
}

async function prepareJob({
	ctx,
	options,
	current,
	base,
	messages,
	background,
}: {
	ctx: ExtensionContext;
	options: WiringOptions;
	current: Snapshot;
	base?: PrewarmResult;
	messages?: TurnEndEvent["context"]["llmMessages"];
	background?: boolean;
}): Promise<PrewarmJob | undefined> {
	const { key, entries, branch, config } = current;
	const model = ctx.model;
	if (!key || !model) return;
	const cut = coldCutIndex(entries, config.hotZone.tokens);
	try {
		const cold =
			cut === undefined ? [] : uncoveredEntries(current, cut, base?.coveredTo);
		if (!cold.length) return;
		// Coalesce small deltas during background work. Never defer them at commit.
		if (
			background &&
			base &&
			cold.reduce((sum, item) => sum + item.tokens, 0) <
				Math.min(config.pages.minTokens, config.hotZone.tokens / 2)
		)
			return;
		messages ??= convertToLlm(current.messages);
		if (!messages.length) return;
		cold.sort((a, b) => a.rawIndex - b.rawIndex);

		const target = base?.commit.target ?? pageTarget(config, ctx, options);
		const latest = prewarmDirectory(branch, base);
		const planned = await planPrewarmPages(cold, latest, target, config);
		if (!planned.pages.length) return;
		const tools = collectPrewarmTools(cold, config);
		const batch = pageBatch(branch, latest, planned);
		return {
			key,
			priorUsage: base?.usage,
			messages,
			model,
			sessionId: target.sessionId,
			...batch,
			tools,
			lastChange: cold.findLast((entry) => entry.confirmedChange)
				?.confirmedChange,
			target,
			config,
		};
	} catch (error) {
		log(ctx, config, "warn", `prewarm setup failed: ${messageOf(error)}`);
	}
}

function launch(
	state: State,
	controller: PrewarmController,
	job: PrewarmJob,
	signal: AbortSignal | undefined,
	background: boolean,
) {
	void controller.start(job).then((result) => {
		if (state.controller !== controller || signal?.aborted) return;
		if (result.kind === "ready") {
			const { stats, usage } = result.artifact;
			state.prewarmReport = { stats, usage };
			if (background) state.readyNotice = result.artifact.commit.pages.length;
		} else if (result.kind === "failed") {
			state.prewarmReport = result;
		}
	});
}
