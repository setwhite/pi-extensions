import type {
	ExtensionContext,
	SessionEntry,
	SessionProjection,
} from "@earendil-works/pi-coding-agent";
import { type Config, DEFAULTS } from "../config/index.ts";
import { estimateTokens } from "../pages/index.ts";
import { historyTokens, type PlanEntry } from "../plan/index.ts";
import { log } from "./status.ts";
import { isRecord } from "./text.ts";
import { extractOversizedInputs, extractToolTarget } from "./tools.ts";
import type { AgentMessage, State, ViewEntry } from "./types.ts";

/** 一次事件只取一次分支，按叶子缓存投影，避免单轮内反复全量扫描。 */
export function snapshot(
	ctx: ExtensionContext,
	config: Config,
	state?: State,
	usage = ctx.getContextUsage(),
) {
	const contextWindow = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (contextWindow === undefined || contextWindow <= 0) return undefined;

	const branch = ctx.sessionManager.getBranch();
	const projection = ctx.sessionManager.buildSessionProjection();
	const root = branch[0]?.id;
	const compacted = branch.findLast((entry) => entry.type === "compaction")?.id;
	const cycle =
		root === undefined
			? undefined
			: `${ctx.sessionManager.getSessionId()}:${root}:${compacted ?? ""}`;
	const edit = branch.findLast((entry) => entry.type === "context_edit")?.id;
	const leaf = branch.at(-1)?.id;
	const cached = state?.projectionCache;
	const hit =
		cached !== undefined &&
		cached.rootId === root &&
		cached.leafId === leaf &&
		cached.length === branch.length &&
		cached.config === config;
	const { entries, missingSources } = hit
		? cached
		: project(branch, projection, config);
	if (state && !hit && missingSources === 0) {
		state.projectionCache = {
			rootId: root,
			leafId: leaf,
			length: branch.length,
			config,
			entries,
			missingSources,
		};
	}
	if (missingSources > 0) {
		log(
			ctx,
			config,
			"debug",
			`projection entries skipped for missing branch index: ${missingSources}`,
		);
		return undefined;
	}
	const history = historyTokens(entries, usage?.tokens ?? null);
	const system = branch.findLast(
		(entry) => entry.type === "message" && entry.message.role === "system",
	);
	const fixedTokens =
		system?.type === "message" ? estimateSystemTokens(system.message) : 0;
	return {
		config,
		branch,
		entries,
		messages: projection.messages,
		contextWindow,
		history,
		fixedTokens,
		cycle,
		frozen: state?.attempt?.cycle === cycle ? state?.attempt : undefined,
		key: cycle === undefined ? undefined : `${cycle}:${edit ?? ""}`,
	};
}

export type Snapshot = NonNullable<ReturnType<typeof snapshot>>;

/** 切点按宿主投影取；压缩摘要是合成消息，不是需要换出的原文。 */
export function uncoveredEntries(
	{ branch, entries }: Snapshot,
	cut: number,
	coveredTo = 0,
): ViewEntry[] {
	return entries
		.slice(0, cut)
		.filter(
			(entry) =>
				entry.rawIndex >= coveredTo &&
				branch[entry.rawIndex]?.type !== "compaction" &&
				branch[entry.rawIndex]?.type !== "context_edit",
		);
}

export function project(
	branch: readonly SessionEntry[],
	projection: SessionProjection,
	config: Config = DEFAULTS,
) {
	const { indices, edited, callsByResult } = indexBranch(branch);
	const excludedTools = new Set(config.tools.excludeTools);
	const includePageThinking = !config.pages.stripThinking;
	const entries: ViewEntry[] = [];
	let missingSources = 0;
	for (const projected of projection.entries) {
		const source = projected.sourceEntry;
		// 没有分支下标就没有页号，落不了页；跳过而不是伪造第 0 条。
		const rawIndex = indices.get(source.id);
		if (rawIndex === undefined) {
			missingSources += 1;
			continue;
		}
		const text = projected.messages
			.map((message) => messageText(message, true))
			.filter((part) => part !== "")
			.join("\n\n");
		const pageText = includePageThinking
			? text
			: projected.messages
					.map((message) => messageText(message, false))
					.filter((part) => part !== "")
					.join("\n\n");
		const role = projected.messages.find(
			(message) => message.role !== "system",
		);
		const kind = kindOf(source, role);
		const toolCallIds = projected.messages.flatMap((message) =>
			toolCalls(message).map((call) => call.id),
		);
		const result = projected.messages.find(
			(message) => message.role === "toolResult",
		);
		const toolCallId = result?.toolCallId;
		const assistantMessage =
			kind === "assistant"
				? projected.messages.find((message) => message.role === "assistant")
				: undefined;
		const oversizedInputs =
			assistantMessage && !edited.has(source.id)
				? extractOversizedInputs(assistantMessage, config)
				: [];
		const toolName = result?.toolName;
		const call = callsByResult.get(source.id);
		const args = isRecord(call?.arguments) ? call.arguments : undefined;
		const command = args?.command;
		const toolTarget = args && extractToolTarget(args);
		entries.push({
			id: source.id,
			kind,
			tokens: estimateTokens(text),
			...(toolCallIds.length === 0 ? {} : { toolCallIds }),
			...(toolCallId === undefined ? {} : { toolCallId }),
			...(edited.has(source.id) ? { offloaded: true } : {}),
			...(toolName !== undefined && excludedTools.has(toolName)
				? { toolExcluded: true }
				: {}),
			rawIndex,
			text,
			pageText,
			...(toolName === undefined ? {} : { toolName }),
			...(typeof command === "string" ? { command } : {}),
			...(toolTarget === undefined ? {} : { toolTarget }),
			...(assistantMessage && Array.isArray(assistantMessage.content)
				? { assistantContent: assistantMessage.content }
				: {}),
			...(oversizedInputs.length > 0 ? { oversizedInputs } : {}),
		});
	}
	return { entries, missingSources };
}

function estimateSystemTokens(message: unknown): number {
	if (!isRecord(message) || message.role !== "system") return 0;
	let chars = 0;
	if (typeof message.content === "string") chars += message.content.length;
	else if (Array.isArray(message.content))
		chars += JSON.stringify(message.content).length;
	if (isRecord(message.sections)) {
		for (const section of Object.values(message.sections)) {
			if (typeof section === "string") chars += section.length;
		}
	}
	if (Array.isArray(message.toolsAdded))
		chars += JSON.stringify(message.toolsAdded).length;
	return Math.ceil(chars / 4);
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

function indexBranch(branch: readonly SessionEntry[]) {
	const indices = new Map<string, number>();
	type Call = ReturnType<typeof toolCalls>[number];
	const pending = new Map<string, Call>();
	const callsByResult = new Map<string, Call>();
	const edited = new Set<string>();
	for (const [index, entry] of branch.entries()) {
		indices.set(entry.id, index);
		if (entry.type === "message") {
			// 不同轮可能复用调用 ID。按分支顺序配对，不能把后来的路径记到旧结果上。
			const message = entry.message;
			if (message.role === "toolResult") {
				const call = pending.get(message.toolCallId);
				if (call) callsByResult.set(entry.id, call);
				pending.delete(message.toolCallId);
			} else {
				for (const call of toolCalls(message)) pending.set(call.id, call);
			}
		}
		if (entry.type === "context_edit" && entry.replacement !== null) {
			edited.add(entry.targetId);
		}
	}
	return { indices, edited, callsByResult };
}

function toolCalls(message: AgentMessage) {
	return message.role === "assistant" && Array.isArray(message.content)
		? message.content.filter((block) => block.type === "toolCall")
		: [];
}

function messageText(message: AgentMessage, includeThinking: boolean): string {
	if ("content" in message)
		return contentText(message.content, includeThinking);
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

export function contentText(content: unknown, includeThinking = true): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.map((block) => blockText(block, includeThinking))
		.filter((part) => part !== "")
		.join("\n");
}

function blockText(block: unknown, includeThinking: boolean): string {
	if (!isRecord(block)) return "";
	if (block.type === "text") {
		return typeof block.text === "string" ? block.text : "";
	}
	if (block.type === "thinking") {
		if (!includeThinking) return "";
		if (typeof block.thinking === "string") return block.thinking;
		return typeof block.text === "string" ? block.text : "";
	}
	if (block.type === "toolCall") {
		return `${String(block.name)} ${JSON.stringify(block.arguments)}`;
	}
	if (block.type === "image") return "[image]";
	return "";
}
