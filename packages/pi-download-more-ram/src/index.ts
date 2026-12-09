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
} from "@earendil-works/pi-coding-agent";
import { agentDir, type Config, dataDir, loadConfig } from "./config.ts";
import {
	type DirectoryGroup,
	inheritSummary,
	type PageRef,
} from "./directory.ts";
import {
	estimateTokens,
	nextPageNumber,
	type PageEntry,
	planPages,
	writePage,
} from "./pages.ts";
import {
	type CompactionPlan,
	historyTokens,
	type PlanEntry,
	planCompaction,
	reachedWatermark,
} from "./plan.ts";

const KIND = "pi-download-more-ram";
const VERSION = 1;

type Usage = Parameters<ExtensionAPI["appendUsage"]>[0]["usage"];
type AgentMessage = ProjectedSessionEntry["messages"][number];

/** 预热产物：边界只负责拼装，不再调模型。 */
export type PreparedCompaction = {
	readonly pages: readonly PageRef[];
	readonly groups: readonly DirectoryGroup[];
	readonly indexRef?: string;
	readonly usage?: {
		readonly provider: string;
		readonly model: string;
		readonly usage: Usage;
		readonly note?: string;
	};
};

export type WiringOptions = {
	readonly env?: NodeJS.ProcessEnv;
	readonly configPath?: string;
	/** 预热结果来源；测试注入，T03 接到真实预热存储。 */
	readonly prepared?: (ctx: ExtensionContext) => PreparedCompaction | undefined;
};

type State = {
	config?: Config;
	configError?: string;
	reportedConfig: boolean;
	recorded: WeakSet<object>;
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
		};

		pi.on("session_start", (_event, ctx) => {
			ensureConfig(state, options, ctx);
		});

		pi.on("agent_before_settle", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			return settle(state, ctx, event, options, pi);
		});

		pi.on("session_before_compact", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			return compact(state, ctx, event, options, pi);
		});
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

	const artifact = options.prepared?.(ctx);
	if (!usable(artifact)) return undefined;

	const previous = latestCompaction(branch);
	const ours = isOurs(previous);
	const summary = inheritSummary(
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
	if (plan.kind !== "plan") return undefined;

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

	const artifact = options.prepared?.(ctx);
	if (!usable(artifact)) return { cancel: true };

	const usage = ctx.getContextUsage();
	const contextWindow = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (contextWindow === undefined || contextWindow <= 0) return undefined;

	const branch = ctx.sessionManager.getBranch();
	const view = project(branch, ctx.sessionManager.buildSessionProjection());
	const previous = latestCompaction(branch);
	const ours = isOurs(previous);
	const summary = inheritSummary(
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
	if (plan.kind !== "plan") return { cancel: true };

	recordUsage(pi, state, artifact);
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
	return {
		kind: KIND,
		version: VERSION,
		pages: [...artifact.pages, ...written],
		groups: [...previousGroups, ...artifact.groups],
		...(artifact.indexRef === undefined ? {} : { indexRef: artifact.indexRef }),
	};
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
