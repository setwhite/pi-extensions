import type {
	ExtensionContext,
	SessionEntry,
	TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type { PageListEntry, PageRef } from "../directory/index.ts";
import {
	nextPageNumber,
	type PagePlan,
	type PageTurn,
	pagePathFor,
	planPages,
	readPageListEntry,
} from "../pages/index.ts";
import {
	coldCutIndex,
	cutPoints,
	effectiveWatermark,
	historyTokens,
} from "../plan/index.ts";
import {
	type PreparedCompaction,
	type PreviousDirectory,
	PrewarmController,
	type PrewarmJob,
	type PrewarmPage,
	type PrewarmStream,
} from "../prewarm/index.ts";
import {
	groupsOf,
	indexRefOf,
	isOurs,
	latestCompaction,
	pagesOf,
	uniquePages,
} from "./details.ts";
import { pageEntryOf } from "./page.ts";
import { pageTarget } from "./paths.ts";
import { projectBranch } from "./project.ts";
import { clearStatus, log, setStatus } from "./status.ts";
import { firstLine, messageOf } from "./text.ts";
import type { BranchView, State, ViewEntry, WiringOptions } from "./types.ts";

function ensureController(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
): PrewarmController | undefined {
	if (options.prepared !== undefined) return undefined;
	if (state.controller !== undefined) return state.controller;
	const stream: PrewarmStream =
		options.prewarm?.stream ??
		((model, context, streamOptions) =>
			ctx.modelRegistry.streamSimple(model, context, streamOptions));
	state.controller = new PrewarmController({
		stream,
		...(options.prewarm?.now === undefined ? {} : { now: options.prewarm.now }),
		...(options.prewarm?.sleep === undefined
			? {}
			: { sleep: options.prewarm.sleep }),
	});
	return state.controller;
}

function prewarmKey(
	ctx: ExtensionContext,
	branch: readonly SessionEntry[],
): string | undefined {
	const root = branch[0]?.id;
	return root === undefined
		? undefined
		: `${ctx.sessionManager.getSessionId()}:${root}`;
}

export function readyPrewarm(
	state: State,
	ctx: ExtensionContext,
	branch: readonly SessionEntry[],
): PreparedCompaction | undefined {
	const key = prewarmKey(ctx, branch);
	return key === undefined ? undefined : state.controller?.readyFor(key);
}

export async function waitForPrewarm(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
	config: Config,
	branch: readonly SessionEntry[],
	signal: AbortSignal | undefined,
): Promise<PreparedCompaction | undefined> {
	const controller = ensureController(state, ctx, options);
	if (controller === undefined) return undefined;
	const key = prewarmKey(ctx, branch);
	if (key === undefined) return undefined;
	setStatus(ctx, "waiting for prewarm…");
	const result = await controller.wait(key, config.prewarm.waitMs, signal);
	switch (result.kind) {
		case "ready":
			clearStatus(ctx);
			return result.artifact;
		case "timeout":
			log(ctx, config, "warn", "prewarm timed out; skipped compaction");
			break;
		case "failed":
			log(ctx, config, "warn", `prewarm failed: ${result.message}`);
			break;
		case "none":
			log(ctx, config, "warn", "no prewarmed directory; skipped compaction");
			break;
		case "aborted":
			break;
	}
	clearStatus(ctx);
	return undefined;
}

export async function triggerPrewarm(
	state: State,
	ctx: ExtensionContext,
	event: TurnEndEvent,
	options: WiringOptions,
): Promise<void> {
	const config = state.config;
	const signal = ctx.signal;
	if (config?.watermark.enabled !== true || signal?.aborted === true) return;
	const usage = ctx.getContextUsage();
	const contextWindow = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (contextWindow === undefined || contextWindow <= 0) return;
	const { branch, view } = projectBranch(ctx, config);
	const history = historyTokens(view.entries, usage?.tokens ?? null);
	if (
		history <
		effectiveWatermark(config, contextWindow) - config.hotZone.tokens
	)
		return;

	const cut = coldCutIndex(view.entries, config.hotZone.tokens);
	if (cut === undefined) return;
	const key = prewarmKey(ctx, branch);
	if (key === undefined) return;
	const controller = ensureController(state, ctx, options);
	if (controller === undefined || controller.hasInflight(key)) return;
	let job: PrewarmJob | undefined;
	try {
		job = await buildPrewarmJob(
			ctx,
			event,
			config,
			view,
			key,
			cut,
			options,
			controller.readyFor(key),
		);
	} catch (error) {
		log(ctx, config, "warn", `prewarm setup failed: ${messageOf(error)}`);
		return;
	}
	if (job === undefined || signal?.aborted) return;
	const running = controller.start(job);
	setStatus(ctx, "prewarming directory…");
	const done = (): void => {
		if (state.controller === controller) clearStatus(ctx);
	};
	void running.then(done, done);
}

async function buildPrewarmJob(
	ctx: ExtensionContext,
	event: TurnEndEvent,
	config: Config,
	view: BranchView,
	key: string,
	cut: number,
	options: WiringOptions,
	base: PreparedCompaction | undefined,
): Promise<PrewarmJob | undefined> {
	const branch = ctx.sessionManager.getBranch();
	const previousEntry = latestCompaction(branch);
	const ours = isOurs(previousEntry);
	const detailsPages = ours ? pagesOf(previousEntry) : [];
	const basePages = base?.pages ?? [];
	const previousPages = uniquePages([...detailsPages, ...basePages]);
	const previousGroups =
		base?.detailsGroups ??
		base?.groups ??
		(ours ? groupsOf(previousEntry) : []);
	const alreadyPaged = previousPages.reduce(
		(max, page) => Math.max(max, page.to),
		0,
	);
	const cold = view.entries.slice(0, cut).flatMap((entry) => {
		const item = view.byId.get(entry.id);
		return item === undefined || item.rawIndex + 1 <= alreadyPaged
			? []
			: [item];
	});
	if (cold.length === 0) return undefined;

	const sessionId = ctx.sessionManager.getSessionId();
	const target = pageTarget(config, ctx, options);
	const firstPage = await nextPageNumber(
		target,
		previousPages.map((page) => page.number),
	);
	const plans = planPages(pageTurns(cold), {
		minTokens: config.pages.minTokens,
		maxBytes: config.pages.maxBytes,
		firstPage,
	});
	if (plans.length === 0) return undefined;

	const planned: PrewarmPage[] = [];
	const fresh: PageRef[] = [];
	for (const plan of plans) {
		const entry = pageListOfPlan(plan);
		const path = await pagePathFor(plan, target);
		planned.push({ page: plan, target, entry });
		fresh.push({
			number: entry.number,
			from: entry.from,
			to: entry.to,
			task: entry.task,
			anchors: entry.anchors,
			tools: entry.tools,
			path,
		});
	}

	const messages = event.context?.llmMessages ?? [];
	const model = ctx.model;
	if (messages.length === 0 || model === undefined) return undefined;
	const previousList = await pageListOfPrevious(
		previousPages,
		config.prompt.taskLine,
	);
	const pageList = [...previousList, ...planned.map((item) => item.entry)].sort(
		(left, right) => left.number - right.number,
	);
	const previousSummary = base?.summary ?? previousEntry?.summary;
	const previousIndexRef = base?.indexRef ?? indexRefOf(previousEntry);
	const pendingIndex = base?.commit?.index;
	const previousIsOurs = base !== undefined || ours;
	const foreignSummary = previousIsOurs
		? retainedForeignSummary(branch, previousSummary)
		: undefined;
	const previous: PreviousDirectory = {
		...(previousSummary === undefined ? {} : { summary: previousSummary }),
		ours: previousIsOurs,
		...(foreignSummary === undefined ? {} : { foreignSummary }),
		groups: previousGroups,
		...(previousIndexRef === undefined ? {} : { indexRef: previousIndexRef }),
		...(pendingIndex === undefined ? {} : { pendingIndex }),
	};
	return {
		key,
		messages,
		model,
		sessionId,
		pageRefs: uniquePages([...previousPages, ...fresh]),
		pageList,
		pages: [...(base?.commit?.pages ?? []), ...planned],
		previous,
		target,
		config,
	};
}

function retainedForeignSummary(
	branch: readonly SessionEntry[],
	summary: string | undefined,
): string | undefined {
	if (summary === undefined) return undefined;
	const entry = branch.findLast(
		(item) => item.type === "compaction" && !isOurs(item),
	);
	if (entry?.type !== "compaction" || entry.summary === "") return undefined;
	const original = entry.summary;
	const separator = original.endsWith("\n") ? "" : "\n";
	if (summary.startsWith(`${original}${separator}`)) return original;

	// 旧版搬运会裁掉末尾空白。只继承仍留在当前摘要里的原生段落。
	const trimmed = original.trimEnd();
	return trimmed !== "" && summary.startsWith(`${trimmed}\n`)
		? original
		: undefined;
}

function pageTurns(entries: readonly ViewEntry[]): PageTurn[] {
	const ends = cutPoints(entries.map((entry) => entry.plan));
	ends.push(entries.length);
	let start = 0;
	return ends.map((end) => {
		const turn = { entries: entries.slice(start, end).map(pageEntryOf) };
		start = end;
		return turn;
	});
}

function pageListOfPlan(plan: PagePlan): PageListEntry {
	const entries = plan.turns.flatMap((turn) => turn.entries);
	return {
		number: plan.number,
		from: plan.from,
		to: plan.to,
		task: plan.task,
		anchors: entries
			.filter((entry) => entry.role === "user")
			.map((entry) => firstLine(entry.content)),
		tools: entries
			.filter((entry) => entry.role !== "user" && entry.role !== "assistant")
			.map((entry) => entry.role),
	};
}

async function pageListOfPrevious(
	pages: readonly PageRef[],
	taskLine: string,
): Promise<PageListEntry[]> {
	const entries: PageListEntry[] = [];
	for (const page of pages) {
		let anchors = page.anchors;
		let tools = page.tools;
		if (anchors === undefined || tools === undefined) {
			const meta = await readPageListEntry(page.path, taskLine);
			anchors = meta?.anchors ?? [];
			tools = meta?.tools ?? [];
		}
		entries.push({
			number: page.number,
			from: page.from,
			to: page.to,
			task: page.task,
			anchors,
			tools,
		});
	}
	return entries;
}
