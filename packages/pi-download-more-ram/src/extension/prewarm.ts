import type {
	ExtensionContext,
	SessionEntry,
	TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type { PageListEntry, PageRef } from "../directory/index.ts";
import {
	nextPageNumber,
	type PageEntry,
	type PagePlan,
	type PageTurn,
	pagePathFor,
	planPages,
	readPageListEntry,
} from "../pages/index.ts";
import {
	coldCutIndex,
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
import { pagesDir } from "./paths.ts";
import { project } from "./project.ts";
import { clearStatus, setStatus } from "./status.ts";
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
): Promise<PreparedCompaction | undefined> {
	const controller = ensureController(state, ctx, options);
	if (controller === undefined) return undefined;
	const key = prewarmKey(ctx, branch);
	if (key === undefined) return undefined;
	setStatus(ctx, "waiting for prewarm…");
	const result = await controller.wait(key, config.prewarm.waitMs, ctx.signal);
	switch (result.kind) {
		case "ready":
			clearStatus(ctx);
			return result.artifact;
		case "timeout":
			ctx.ui.notify(
				"pi-download-more-ram: prewarm timed out; skipped compaction",
				"warning",
			);
			break;
		case "failed":
			ctx.ui.notify(
				`pi-download-more-ram: prewarm failed: ${result.message}`,
				"warning",
			);
			break;
		case "none":
			ctx.ui.notify(
				"pi-download-more-ram: no prewarmed directory; skipped compaction",
				"warning",
			);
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
	if (config?.watermark.enabled !== true) return;
	const usage = ctx.getContextUsage();
	const contextWindow = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (contextWindow === undefined || contextWindow <= 0) return;
	const branch = ctx.sessionManager.getBranch();
	const view = project(branch, ctx.sessionManager.buildSessionProjection());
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
		ctx.ui.notify(
			`pi-download-more-ram: prewarm setup failed: ${messageOf(error)}`,
			"warning",
		);
		return;
	}
	if (job === undefined) return;
	controller.start(job);
	setStatus(ctx, "prewarming directory…");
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
	const target = {
		dir: pagesDir(config, options),
		sessionId,
		branchLeafId: ctx.sessionManager.getLeafId() ?? "default",
		prompt: config.prompt,
	};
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

	let previousNumber = previousPages.reduce(
		(max, page) => Math.max(max, page.number),
		0,
	);
	const planned: PrewarmPage[] = [];
	const fresh: PageRef[] = [];
	for (const plan of plans) {
		const entry = pageListOfPlan(
			plan,
			previousNumber === 0 ? undefined : previousNumber,
		);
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
		previousNumber = entry.number;
	}

	const messages = event.context?.llmMessages ?? [];
	const model = ctx.model;
	if (messages.length === 0 || model === undefined) return undefined;
	const previousList = await pageListOfPrevious(
		previousPages,
		config.prompt.taskLine,
	);
	const pageList = withPrevious([
		...previousList,
		...planned.map((item) => item.entry),
	]);
	const previousSummary = base?.summary ?? previousEntry?.summary;
	const previousIndexRef = base?.indexRef ?? indexRefOf(previousEntry);
	const previous: PreviousDirectory = {
		...(previousSummary === undefined ? {} : { summary: previousSummary }),
		ours: base === undefined ? ours : true,
		groups: previousGroups,
		...(previousIndexRef === undefined ? {} : { indexRef: previousIndexRef }),
	};
	return {
		key,
		messages,
		model,
		sessionId,
		pageRefs: uniquePages([...previousPages, ...fresh]),
		pageList,
		pages: planned,
		carried: uniquePages(basePages),
		fresh,
		previous,
		target,
		config,
	};
}

function pageTurns(entries: readonly ViewEntry[]): PageTurn[] {
	const turns: PageTurn[] = [];
	let current: PageEntry[] = [];
	const pending = new Set<string>();
	const flush = (): void => {
		if (current.length === 0) return;
		turns.push({ entries: current });
		current = [];
	};
	for (const entry of entries) {
		current.push(pageEntryOf(entry));
		if (entry.plan.kind === "assistant") {
			for (const id of entry.plan.toolCallIds ?? []) pending.add(id);
		}
		if (
			entry.plan.kind === "toolResult" &&
			entry.plan.toolCallId !== undefined
		) {
			pending.delete(entry.plan.toolCallId);
		}
		if (
			pending.size === 0 &&
			(entry.plan.kind === "assistant" || entry.plan.kind === "toolResult")
		) {
			flush();
		}
	}
	flush();
	return turns;
}

function pageEntryOf(entry: ViewEntry): PageEntry {
	return {
		index: entry.rawIndex + 1,
		role:
			entry.plan.kind === "toolResult"
				? (entry.toolName ?? "tool")
				: entry.plan.kind,
		content: entry.text,
		...(entry.command === undefined ? {} : { tool: entry.command }),
	};
}

function pageListOfPlan(
	plan: PagePlan,
	previous: number | undefined,
): PageListEntry {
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
		...(previous === undefined ? {} : { previous }),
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

function withPrevious(entries: readonly PageListEntry[]): PageListEntry[] {
	const sorted = [...entries].sort((left, right) => left.number - right.number);
	return sorted.map((entry, index) => ({
		...entry,
		...(index === 0 ? {} : { previous: sorted[index - 1]?.number }),
	}));
}
