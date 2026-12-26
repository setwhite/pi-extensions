import {
	buildSessionProjection,
	type ExtensionContext,
	type SessionEntry,
	type SessionProjection,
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
	let entries: ViewEntry[];
	let missingSources: number;
	if (hit) {
		entries = cached.entries;
		missingSources = cached.missingSources;
	} else if (cached && extendsSafe(cached, branch, root, config)) {
		const suffix = branch.slice(cached.length);
		const projected = project(suffix, buildSessionProjection(suffix), config, {
			rawIndexOffset: cached.length,
			pending: pendingCalls(cached.entries),
		});
		entries = [...cached.entries, ...projected.entries];
		missingSources = projected.missingSources;
	} else {
		const projected = project(
			branch,
			ctx.sessionManager.buildSessionProjection(),
			config,
		);
		entries = projected.entries;
		missingSources = projected.missingSources;
	}
	if (state && !hit && missingSources === 0) {
		state.projectionCache = {
			rootId: root,
			leafId: leaf,
			length: branch.length,
			branchIds: branch.map((entry) => entry.id),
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
		contextWindow,
		history,
		fixedTokens,
		cycle,
		key: cycle === undefined ? undefined : `${cycle}:${edit ?? ""}`,
	};
}

export type Snapshot = NonNullable<ReturnType<typeof snapshot>>;

function extendsSafe(
	cached: NonNullable<State["projectionCache"]>,
	branch: readonly SessionEntry[],
	root: string | undefined,
	config: Config,
): boolean {
	if (
		cached.rootId !== root ||
		cached.config !== config ||
		branch.length <= cached.length
	) {
		return false;
	}
	for (let index = 0; index < cached.length; index++) {
		if (branch[index]?.id !== cached.branchIds[index]) return false;
	}
	return branch
		.slice(cached.length)
		.every(
			(entry) => entry.type !== "compaction" && entry.type !== "context_edit",
		);
}

function pendingCalls(entries: readonly ViewEntry[]): Map<string, ToolCall> {
	const pending = new Map<string, ToolCall>();
	for (const entry of entries) {
		if (entry.kind === "assistant" && entry.assistantContent) {
			for (const call of toolCallsFromContent(entry.assistantContent)) {
				pending.set(call.id, call);
			}
		} else if (entry.toolCallId !== undefined) {
			pending.delete(entry.toolCallId);
		}
	}
	return pending;
}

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

type ToolCall = { id: string; name: string; arguments: unknown };

export function project(
	branch: readonly SessionEntry[],
	projection: SessionProjection,
	config: Config = DEFAULTS,
	options: {
		rawIndexOffset?: number;
		pending?: ReadonlyMap<string, ToolCall>;
	} = {},
) {
	const { indices, edited, callsByResult } = indexBranch(
		branch,
		options.rawIndexOffset ?? 0,
		options.pending,
	);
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
		const bash =
			source.type === "message" && source.message.role === "bashExecution"
				? source.message
				: undefined;
		const command = args?.command ?? bash?.command;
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
			...(bash && typeof bash.exitCode === "number"
				? { exitCode: bash.exitCode }
				: {}),
			...(bash?.cancelled === true ? { cancelled: true } : {}),
			...(bash?.truncated === true ? { truncated: true } : {}),
			...(bash && typeof bash.fullOutputPath === "string"
				? { fullOutputPath: bash.fullOutputPath }
				: {}),
			...(bash && typeof bash.fullOutputError === "string"
				? { fullOutputError: bash.fullOutputError }
				: {}),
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

function indexBranch(
	branch: readonly SessionEntry[],
	offset: number,
	initialPending?: ReadonlyMap<string, ToolCall>,
) {
	const indices = new Map<string, number>();
	const pending = new Map<string, ToolCall>(initialPending);
	const callsByResult = new Map<string, ToolCall>();
	const edited = new Set<string>();
	for (const [index, entry] of branch.entries()) {
		indices.set(entry.id, offset + index);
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

function toolCalls(message: AgentMessage): ToolCall[] {
	return message.role === "assistant" && Array.isArray(message.content)
		? toolCallsFromContent(message.content)
		: [];
}

function toolCallsFromContent(content: readonly unknown[]): ToolCall[] {
	const calls: ToolCall[] = [];
	for (const block of content) {
		if (
			isRecord(block) &&
			block.type === "toolCall" &&
			typeof block.id === "string" &&
			typeof block.name === "string"
		) {
			calls.push({
				id: block.id,
				name: block.name,
				arguments: block.arguments,
			});
		}
	}
	return calls;
}

function messageText(message: AgentMessage, includeThinking: boolean): string {
	if (message.role === "bashExecution") return bashText(message);
	if ("content" in message)
		return contentText(message.content, includeThinking);
	if (
		message.role === "branchSummary" ||
		message.role === "compactionSummary"
	) {
		return message.summary;
	}
	return "";
}

function bashText(
	message: Extract<AgentMessage, { role: "bashExecution" }>,
): string {
	const parts = [`$ ${message.command}`];
	if (message.output !== "") parts.push(message.output);
	if (message.cancelled) parts.push("(command cancelled)");
	else if (typeof message.exitCode === "number" && message.exitCode !== 0) {
		parts.push(`Command exited with code ${message.exitCode}`);
	}
	if (message.truncated) {
		parts.push(
			message.fullOutputPath
				? `Output truncated. Full output: ${message.fullOutputPath}`
				: "Output truncated.",
		);
	}
	if (message.fullOutputError) parts.push(message.fullOutputError);
	return parts.join("\n");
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
