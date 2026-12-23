import {
	convertToLlm,
	type ExtensionContext,
	type TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { coldCutIndex, effectiveWatermark } from "../plan/index.ts";
import {
	buildArchive,
	type CompactionInput,
	PrewarmController,
	type PrewarmJob,
} from "../prewarm/index.ts";
import { prewarmDirectory } from "./details.ts";
import { planPrewarmPages } from "./page.ts";
import { pageTarget } from "./paths.ts";
import { type Snapshot, uncoveredEntries } from "./project.ts";
import { log, notifyProgress, pageCount, toolCount } from "./status.ts";
import { messageOf } from "./text.ts";
import { collectPrewarmTools } from "./tools.ts";
import type { State, WiringOptions } from "./types.ts";

export function resetPrewarm(state: State): void {
	state.attempt = undefined;
	discardPrewarm(state);
}

// Discard invalid files without granting a second request in this cycle.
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
	const job = current.frozen
		? undefined
		: await prepareJob(ctx, options, current, messages);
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

// Use the frozen archive. If this turn crossed both thresholds, permit the first attempt here.
export async function waitForCoverage(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
	current: Snapshot,
	signal: AbortSignal | undefined,
	event?: TurnEndEvent | { type: "agent_before_settle"; canSkip: boolean },
): Promise<Coverage> {
	const { key, config, cycle } = current;
	if (!key || !cycle) return { kind: "none" };
	const controller = ensureController(state, ctx, options);
	const stale = () => state.controller !== controller || signal?.aborted;
	const deadline = performance.now() + config.prewarm.waitMs;
	const messages =
		event?.type === "turn_end" ? event.context.llmMessages : undefined;
	let job: Job | undefined;
	if (!current.frozen) {
		job = await prepareJob(ctx, options, current, messages);
		if (stale()) return { kind: "aborted" };
		if (!job) return { kind: "none" };
		if (performance.now() < deadline)
			launch(state, controller, job, signal, false);
	}
	if (controller.hasInflight(key)) {
		const hint =
			event?.type === "turn_end" && signal
				? " · Esc to stop"
				: event?.type === "agent_before_settle" && event.canSkip
					? " · Esc to skip"
					: "";
		notifyProgress(ctx, `Waiting for archive…${hint}`, config);
	}
	const result = await controller.wait(
		key,
		Math.max(0, deadline - performance.now()),
		signal,
	);
	if (stale()) return { kind: "aborted" };
	if (result.kind === "aborted") {
		controller.abortAll();
		return { kind: "aborted" };
	}
	reportPrewarm(state, ctx);
	if (result.kind === "ready") return result;

	// A failed, timed-out or invalidated request can only fall back to local pages.
	controller.abortAll();
	if (result.kind === "timeout" || (!current.frozen && result.kind === "none"))
		log(ctx, config, "warn", "prewarm timed out; using local page index");
	job ??= await prepareJob(ctx, options, current, messages);
	if (stale()) return { kind: "aborted" };
	if (!job) return { kind: "none" };
	try {
		const artifact = await buildArchive(job);
		if (stale()) return { kind: "aborted" };
		return {
			kind: "ready",
			artifact: { ...artifact, usage: current.frozen?.usage },
		};
	} catch (error) {
		log(ctx, config, "warn", `local archive failed: ${messageOf(error)}`);
		return { kind: "none" };
	}
}

type Job = PrewarmJob & {
	readonly cycle: string;
	readonly firstKeptEntryId: string;
};

async function prepareJob(
	ctx: ExtensionContext,
	options: WiringOptions,
	current: Snapshot,
	messages?: TurnEndEvent["context"]["llmMessages"],
): Promise<Job | undefined> {
	const { key, cycle, entries, branch, config } = current;
	const model = ctx.model;
	if (!key || !cycle || !model) return;
	const cut = coldCutIndex(
		entries,
		config.hotZone.tokens,
		current.frozen?.firstKeptEntryId,
	);
	if (cut === undefined) return;
	const firstKeptEntryId = entries[cut]?.id;
	if (!firstKeptEntryId) return;
	try {
		const cold = uncoveredEntries(current, cut);
		if (!cold.length) return;
		messages ??= convertToLlm(current.messages);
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
			firstKeptEntryId,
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
	}
}

function launch(
	state: State,
	controller: PrewarmController,
	job: Job,
	signal: AbortSignal | undefined,
	background: boolean,
) {
	if (state.attempt?.cycle === job.cycle) return;
	const attempt: NonNullable<State["attempt"]> = {
		cycle: job.cycle,
		firstKeptEntryId: job.firstKeptEntryId,
	};
	state.attempt = attempt;
	void controller.start(job).then((result) => {
		if (state.controller !== controller || signal?.aborted) return;
		if (result.kind === "ready") {
			const { stats, usage } = result.artifact;
			attempt.usage = usage;
			state.prewarmReport = { stats, usage };
			if (background) state.readyNotice = result.artifact.commit.pages.length;
		} else if (result.kind === "failed") {
			state.prewarmReport = result;
		}
	});
}
