import type {
	AgentBeforeSettleEvent,
	AgentBeforeSettleEventResult,
	CompactionEntry,
	ExtensionAPI,
	ExtensionContext,
	ProjectedSessionEntry,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
	SessionBoundaryDraft,
	SessionEntry,
	SessionProjection,
	TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { agentDir, type Config, dataDir, loadConfig } from "./config.ts";
import {
	type DirectoryGroup,
	inheritSummary,
	type PageListEntry,
	type PageRef,
} from "./directory.ts";
import {
	estimateTokens,
	nextPageNumber,
	type PageEntry,
	type PagePlan,
	type PageTurn,
	pagePathFor,
	planPages,
	readPageListEntry,
	writePage,
} from "./pages.ts";
import {
	type CompactionPlan,
	coldCutIndex,
	effectiveWatermark,
	historyTokens,
	type PlanEntry,
	planCompaction,
	reachedWatermark,
} from "./plan.ts";
import {
	commitPrewarm,
	type PreparedCompaction,
	type PreviousDirectory,
	PrewarmController,
	type PrewarmJob,
	type PrewarmPage,
	type PrewarmStream,
} from "./prewarm.ts";

const KIND = "pi-download-more-ram";
const VERSION = 1;

type AgentMessage = ProjectedSessionEntry["messages"][number];

export type { PreparedCompaction } from "./prewarm.ts";

export type WiringOptions = {
	readonly env?: NodeJS.ProcessEnv;
	readonly configPath?: string;
	/** 预热结果来源；测试可注入固定产物，注入后不启动后台预热。 */
	readonly prepared?: (ctx: ExtensionContext) => PreparedCompaction | undefined;
	/** 预热依赖的测试替身；正常运行时留空。 */
	readonly prewarm?: {
		readonly stream?: PrewarmStream;
		readonly now?: () => number;
		readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
	};
};

const STATUS_KEY = "pi-download-more-ram";

type State = {
	config?: Config;
	configError?: string;
	reportedConfig: boolean;
	recorded: WeakSet<object>;
	controller?: PrewarmController;
	skips: number;
};

type ViewEntry = {
	readonly plan: PlanEntry;
	/** 分支里的 0 基条目下标，页标题用 +1。 */
	readonly rawIndex: number;
	readonly text: string;
	readonly toolName?: string;
	readonly command?: string;
	readonly task: string;
};

type BranchView = {
	readonly entries: readonly PlanEntry[];
	readonly byId: ReadonlyMap<string, ViewEntry>;
};

/**
 * 接线：below 水位线零改动；到线时提交 N 条 context_edit 与 1 条 compaction。
 * 本函数只碰宿主边界，判定与拼装都在纯模块里。
 */
export function createWiring(
	options: WiringOptions = {},
): (pi: ExtensionAPI) => void {
	return (pi) => {
		const state: State = {
			reportedConfig: false,
			recorded: new WeakSet(),
			skips: 0,
		};

		pi.on("session_start", (_event, ctx) => {
			ensureConfig(state, options, ctx);
			state.controller?.abortAll();
			state.controller = undefined;
			state.skips = 0;
			clearStatus(ctx);
		});

		pi.on("turn_end", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			await triggerPrewarm(state, ctx, event, options);
		});

		pi.on("agent_before_settle", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			return settle(state, ctx, event, options, pi);
		});

		pi.on("session_before_compact", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			return compact(state, ctx, event, options, pi);
		});

		pi.on("session_compact", (_event, ctx) => {
			state.controller?.abortAll();
			state.skips = 0;
			clearStatus(ctx);
		});

		const abort = (ctx: ExtensionContext): void => {
			state.controller?.abortAll();
			clearStatus(ctx);
		};
		pi.on("session_before_switch", (_event, ctx) => abort(ctx));
		pi.on("session_before_fork", (_event, ctx) => abort(ctx));
		pi.on("session_before_tree", (_event, ctx) => abort(ctx));
		pi.on("session_shutdown", (_event, ctx) => abort(ctx));
	};
}

export default createWiring();

function ensureConfig(
	state: State,
	options: WiringOptions,
	ctx: ExtensionContext,
): void {
	if (state.config !== undefined || state.configError !== undefined) return;
	try {
		state.config = loadConfig({
			configPath: options.configPath,
			env: options.env,
		});
	} catch (error) {
		state.configError = error instanceof Error ? error.message : String(error);
		if (!state.reportedConfig) {
			ctx.ui.notify(state.configError, "error");
			state.reportedConfig = true;
		}
	}
}

async function settle(
	state: State,
	ctx: ExtensionContext,
	event: AgentBeforeSettleEvent,
	options: WiringOptions,
	pi: ExtensionAPI,
): Promise<AgentBeforeSettleEventResult | undefined> {
	const config = state.config;
	if (config?.watermark.enabled !== true) return undefined;
	if (event.outcome !== "completed") return undefined;

	const usage = ctx.getContextUsage();
	const contextWindow = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (contextWindow === undefined || contextWindow <= 0) return undefined;

	const branch = ctx.sessionManager.getBranch();
	const view = project(branch, ctx.sessionManager.buildSessionProjection());
	const history = historyTokens(view.entries, usage?.tokens ?? null);
	if (!reachedWatermark(config, contextWindow, history)) return undefined;

	const artifact =
		options.prepared?.(ctx) ??
		(await waitForPrewarm(state, ctx, options, config, branch));
	if (!usable(artifact)) {
		if (options.prepared === undefined) state.skips += 1;
		return undefined;
	}

	const previous = latestCompaction(branch);
	const ours = isOurs(previous);
	const summary =
		artifact.summary ??
		inheritSummary(
			previous === undefined ? undefined : { summary: previous.summary, ours },
			artifact.groups,
			config.prompt,
		);
	const plan = planCompaction({
		config,
		entries: view.entries,
		contextWindow,
		usageTokens: usage?.tokens ?? null,
		summaryTokens: estimateTokens(summary),
		pointerTokens: pointerTokens(config),
	});
	if (plan.kind !== "plan") {
		if (plan.kind === "skip") state.skips += 1;
		return undefined;
	}
	if (!branch.some((entry) => entry.id === plan.plan.firstKeptEntryId)) {
		state.skips += 1;
		return undefined;
	}
	const firstKept = view.byId.get(plan.plan.firstKeptEntryId);
	if (
		artifact.coveredTo !== undefined &&
		firstKept !== undefined &&
		firstKept.rawIndex > artifact.coveredTo
	) {
		state.skips += 1;
		return undefined;
	}

	if (ctx.signal?.aborted === true) {
		state.skips += 1;
		return undefined;
	}
	try {
		await commitPrewarm(artifact, config);
	} catch (error) {
		state.controller?.abortAll();
		ctx.ui.notify(
			`pi-download-more-ram: failed to write a page: ${messageOf(error)}`,
			"error",
		);
		return undefined;
	}
	let written: Awaited<ReturnType<typeof writeOffloadPages>>;
	try {
		written = await writeOffloadPages(
			config,
			ctx,
			options,
			view,
			artifact,
			plan.plan,
		);
	} catch (error) {
		ctx.ui.notify(
			`pi-download-more-ram: failed to write a page: ${messageOf(error)}`,
			"error",
		);
		return undefined;
	}
	const entries: SessionBoundaryDraft[] = plan.plan.edits.map((edit) => {
		const replacement = written.replacements.get(edit.entryId) ?? "";
		return {
			type: "context_edit",
			targetId: edit.entryId,
			replacement: { content: [{ type: "text", text: replacement }] },
		};
	});
	entries.push({
		type: "compaction",
		summary,
		firstKeptEntryId: plan.plan.firstKeptEntryId,
		details: detailsOf(previous, ours, artifact, written.pages),
		usage: artifact.usage?.usage,
	});

	recordUsage(pi, state, artifact);
	state.skips = 0;
	clearStatus(ctx);
	return { entries };
}

async function compact(
	state: State,
	ctx: ExtensionContext,
	event: SessionBeforeCompactEvent,
	options: WiringOptions,
	pi: ExtensionAPI,
): Promise<SessionBeforeCompactResult | undefined> {
	const config = state.config;
	if (config?.watermark.enabled !== true) return undefined;
	const takeover =
		event.reason === "manual"
			? config.compaction.takeoverManual
			: config.compaction.takeoverAuto;
	if (!takeover) return undefined;

	const usage = ctx.getContextUsage();
	const contextWindow = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (contextWindow === undefined || contextWindow <= 0) return undefined;

	const branch = ctx.sessionManager.getBranch();
	const view = project(branch, ctx.sessionManager.buildSessionProjection());
	const artifact = options.prepared?.(ctx) ?? readyPrewarm(state, ctx, branch);
	if (!usable(artifact)) return skipCompaction(state, config);
	const previous = latestCompaction(branch);
	const ours = isOurs(previous);
	const summary =
		artifact.summary ??
		inheritSummary(
			previous === undefined ? undefined : { summary: previous.summary, ours },
			artifact.groups,
			config.prompt,
		);
	const plan = planCompaction({
		config,
		entries: view.entries,
		contextWindow,
		usageTokens: usage?.tokens ?? null,
		summaryTokens: estimateTokens(summary),
		pointerTokens: pointerTokens(config),
		manual: event.reason === "manual",
		allowOffload: false,
	});
	if (plan.kind !== "plan") {
		return plan.kind === "skip"
			? skipCompaction(state, config)
			: { cancel: true };
	}
	if (!branch.some((entry) => entry.id === plan.plan.firstKeptEntryId)) {
		return skipCompaction(state, config);
	}
	const firstKept = view.byId.get(plan.plan.firstKeptEntryId);
	if (
		artifact.coveredTo !== undefined &&
		firstKept !== undefined &&
		firstKept.rawIndex > artifact.coveredTo
	) {
		return skipCompaction(state, config);
	}

	if (event.signal.aborted) return { cancel: true };
	try {
		await commitPrewarm(artifact, config);
	} catch (error) {
		state.controller?.abortAll();
		ctx.ui.notify(
			`pi-download-more-ram: failed to write a page: ${messageOf(error)}`,
			"error",
		);
		return { cancel: true };
	}
	recordUsage(pi, state, artifact);
	state.skips = 0;
	return {
		cancel: true,
		compaction: {
			summary,
			firstKeptEntryId: plan.plan.firstKeptEntryId,
			tokensBefore: event.preparation.tokensBefore,
			details: detailsOf(previous, ours, artifact, []),
			usage: artifact.usage?.usage,
		},
	};
}

function skipCompaction(
	state: State,
	config: Config,
): SessionBeforeCompactResult | undefined {
	if (state.skips >= config.compaction.maxSkips) return undefined;
	state.skips += 1;
	return { cancel: true };
}

function usable(
	artifact: PreparedCompaction | undefined,
): artifact is PreparedCompaction {
	return (
		artifact !== undefined &&
		artifact.pages.length > 0 &&
		artifact.groups.length > 0
	);
}

function recordUsage(
	pi: ExtensionAPI,
	state: State,
	artifact: PreparedCompaction,
): void {
	const usage = artifact.usage;
	if (usage === undefined || state.recorded.has(artifact)) return;
	pi.appendUsage({
		kind: KIND,
		provider: usage.provider,
		model: usage.model,
		usage: usage.usage,
		note: usage.note ?? "prewarm",
	});
	state.recorded.add(artifact);
}

/** 从两种视图合成压缩视图：projection 给模型可见内容，raw branch 给稳定下标与工具命令。 */
function project(
	branch: readonly SessionEntry[],
	projection: SessionProjection,
): BranchView {
	const rawIndex = new Map(branch.map((entry, index) => [entry.id, index]));
	const commands = toolCommands(branch);
	const edited = new Set<string>();
	for (const entry of branch) {
		if (entry.type === "context_edit" && entry.replacement !== null) {
			edited.add(entry.targetId);
		}
	}

	const entries: PlanEntry[] = [];
	const byId = new Map<string, ViewEntry>();
	let task = "";
	for (const projected of projection.entries) {
		const source = projected.sourceEntry;
		const text = projected.messages
			.map(messageText)
			.filter((part) => part !== "")
			.join("\n\n");
		const role = projected.messages.find(
			(message) => message.role !== "system",
		);
		const kind = kindOf(source, role);
		if (kind === "user") task = firstLine(text) || task;
		const toolCallIds = toolCalls(projected.messages);
		const result = projected.messages.find(
			(message) => message.role === "toolResult",
		);
		const toolCallId = result?.toolCallId;
		const view: ViewEntry = {
			plan: {
				id: source.id,
				kind,
				tokens: estimateTokens(text),
				...(toolCallIds.length === 0 ? {} : { toolCallIds }),
				...(toolCallId === undefined ? {} : { toolCallId }),
				...(edited.has(source.id) ? { offloaded: true } : {}),
			},
			rawIndex: rawIndex.get(source.id) ?? 0,
			text,
			...(result?.toolName === undefined ? {} : { toolName: result.toolName }),
			...(toolCallId === undefined || !commands.has(toolCallId)
				? {}
				: { command: commands.get(toolCallId) }),
			task,
		};
		entries.push(view.plan);
		byId.set(view.plan.id, view);
	}
	return { entries, byId };
}

function kindOf(
	source: SessionEntry,
	role: AgentMessage | undefined,
): PlanEntry["kind"] {
	if (source.type !== "message" || role === undefined) return "other";
	switch (role.role) {
		case "user":
			return "user";
		case "assistant":
			return "assistant";
		case "toolResult":
			return "toolResult";
		default:
			return "other";
	}
}

function toolCalls(messages: readonly AgentMessage[]): string[] {
	const ids: string[] = [];
	for (const message of messages) {
		if (message.role !== "assistant" || !Array.isArray(message.content)) {
			continue;
		}
		for (const block of message.content) {
			if (block.type === "toolCall") ids.push(block.id);
		}
	}
	return ids;
}

function toolCommands(branch: readonly SessionEntry[]): Map<string, string> {
	const commands = new Map<string, string>();
	for (const entry of branch) {
		if (entry.type !== "message") continue;
		const message = entry.message;
		if (message.role !== "assistant" || !Array.isArray(message.content)) {
			continue;
		}
		for (const block of message.content) {
			if (block.type !== "toolCall") continue;
			const command = block.arguments?.command;
			if (typeof command === "string") commands.set(block.id, command);
		}
	}
	return commands;
}

async function writeOffloadPages(
	config: Config,
	ctx: ExtensionContext,
	options: WiringOptions,
	view: BranchView,
	artifact: PreparedCompaction,
	plan: CompactionPlan,
): Promise<{ pages: PageRef[]; replacements: Map<string, string> }> {
	const target = {
		dir: pagesDir(config, options),
		sessionId: ctx.sessionManager.getSessionId(),
		branchLeafId: ctx.sessionManager.getLeafId() ?? "default",
		prompt: config.prompt,
	};
	let next = await nextPageNumber(
		target,
		artifact.pages.map((page) => page.number),
	);
	const pages: PageRef[] = [];
	const replacements = new Map<string, string>();
	for (const edit of plan.edits) {
		const item = view.byId.get(edit.entryId);
		if (item === undefined) continue;
		const pageEntry: PageEntry = {
			index: item.rawIndex + 1,
			role: item.toolName ?? "tool",
			content: item.text,
			...(item.command === undefined ? {} : { tool: item.command }),
		};
		const [page] = planPages([{ entries: [pageEntry] }], {
			minTokens: 1,
			maxBytes: Number.MAX_SAFE_INTEGER,
			firstPage: next,
		});
		if (page === undefined) continue;
		const path = await writePage(page, target);
		pages.push({
			number: page.number,
			from: page.from,
			to: page.to,
			task: page.task,
			path,
		});
		replacements.set(
			edit.entryId,
			archivedLine(config.prompt.archived, item, path),
		);
		next = page.number + 1;
	}
	return { pages, replacements };
}

function archivedLine(template: string, item: ViewEntry, path: string): string {
	const about =
		item.command === undefined
			? `${item.toolName ?? "tool"} output`
			: firstLine(item.command);
	return template
		.replaceAll("{about}", about)
		.replaceAll("{path}", slash(path));
}

function detailsOf(
	previous: CompactionEntry | undefined,
	ours: boolean,
	artifact: PreparedCompaction,
	written: readonly PageRef[],
): Record<string, unknown> {
	const previousGroups = ours ? groupsOf(previous) : [];
	const previousPages = ours ? pagesOf(previous) : [];
	const indexRef =
		artifact.indexRef ?? (ours ? indexRefOf(previous) : undefined);
	return {
		kind: KIND,
		version: VERSION,
		pages: uniquePages([...previousPages, ...artifact.pages, ...written]),
		groups: artifact.detailsGroups ?? [...previousGroups, ...artifact.groups],
		...(indexRef === undefined ? {} : { indexRef }),
	};
}

function uniquePages(pages: readonly PageRef[]): PageRef[] {
	const byPath = new Map<string, PageRef>();
	for (const page of pages) byPath.set(page.path, page);
	return [...byPath.values()].sort((left, right) => left.number - right.number);
}

function pagesOf(entry: CompactionEntry | undefined): PageRef[] {
	const details = entry?.details;
	if (!isRecord(details) || details.kind !== KIND) return [];
	return Array.isArray(details.pages) ? (details.pages as PageRef[]) : [];
}

function indexRefOf(entry: CompactionEntry | undefined): string | undefined {
	const details = entry?.details;
	if (!isRecord(details) || details.kind !== KIND) return undefined;
	return typeof details.indexRef === "string" ? details.indexRef : undefined;
}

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

function readyPrewarm(
	state: State,
	ctx: ExtensionContext,
	branch: readonly SessionEntry[],
): PreparedCompaction | undefined {
	const key = prewarmKey(ctx, branch);
	return key === undefined ? undefined : state.controller?.readyFor(key);
}

async function waitForPrewarm(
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

async function triggerPrewarm(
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

function setStatus(ctx: ExtensionContext, text: string): void {
	ctx.ui.setStatus?.(STATUS_KEY, text);
}

function clearStatus(ctx: ExtensionContext): void {
	ctx.ui.setStatus?.(STATUS_KEY, undefined);
}

function latestCompaction(
	branch: readonly SessionEntry[],
): CompactionEntry | undefined {
	let latest: CompactionEntry | undefined;
	for (const entry of branch) {
		if (entry.type === "compaction") latest = entry;
	}
	return latest;
}

function isOurs(entry: CompactionEntry | undefined): boolean {
	const details = entry?.details;
	return isRecord(details) && details.kind === KIND;
}

function groupsOf(entry: CompactionEntry | undefined): DirectoryGroup[] {
	const details = entry?.details;
	if (!isRecord(details) || details.kind !== KIND) return [];
	return Array.isArray(details.groups)
		? (details.groups as DirectoryGroup[])
		: [];
}

function pointerTokens(config: Config): number {
	const sample = config.prompt.archived
		.replaceAll("{about}", "tool output")
		.replaceAll("{path}", "/pages/leaf/p001-t1-2-abcdef12.md");
	return estimateTokens(sample);
}

function pagesDir(config: Config, options: WiringOptions): string {
	return config.pages.dir === ""
		? dataDir(agentDir(options.env))
		: config.pages.dir;
}

function messageText(message: AgentMessage): string {
	if ("content" in message) return contentText(message.content);
	if (message.role === "bashExecution") {
		return [`$ ${message.command}`, message.output]
			.filter((part) => part !== "")
			.join("\n");
	}
	if (
		message.role === "branchSummary" ||
		message.role === "compactionSummary"
	) {
		return message.summary;
	}
	return "";
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function contentText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map(blockText)
		.filter((part) => part !== "")
		.join("\n");
}

function blockText(block: unknown): string {
	if (!isRecord(block)) return "";
	if (block.type === "text" || block.type === "thinking") {
		return typeof block.text === "string" ? block.text : "";
	}
	if (block.type === "toolCall") {
		return `${String(block.name)} ${JSON.stringify(block.arguments)}`;
	}
	if (block.type === "image") return "[image]";
	return "";
}

function firstLine(text: string): string {
	return (text.split(/\r?\n/, 1)[0] ?? "").trim();
}

function slash(path: string): string {
	return path.replaceAll("\\", "/");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
