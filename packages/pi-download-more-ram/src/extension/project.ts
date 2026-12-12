import type {
	ExtensionContext,
	SessionEntry,
	SessionProjection,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { estimateTokens } from "../pages/index.ts";
import { historyTokens, type PlanEntry } from "../plan/index.ts";
import { log } from "./status.ts";
import { isRecord } from "./text.ts";
import type { AgentMessage, ViewEntry } from "./types.ts";

/** 一次事件只取一次分支，规划切点与组装目录使用同一份投影。 */
export function snapshot(ctx: ExtensionContext, config: Config) {
	const usage = ctx.getContextUsage();
	const contextWindow = usage?.contextWindow ?? ctx.model?.contextWindow;
	if (contextWindow === undefined || contextWindow <= 0) return undefined;

	const branch = ctx.sessionManager.getBranch();
	const projection = ctx.sessionManager.buildSessionProjection();
	const { entries, missingSources } = project(branch, projection);
	if (missingSources > 0) {
		log(
			ctx,
			config,
			"debug",
			`projection entries skipped for missing branch index: ${missingSources}`,
		);
	}
	const root = branch[0]?.id;
	return {
		config,
		branch,
		entries,
		messages: projection.messages,
		contextWindow,
		history: historyTokens(entries, usage?.tokens ?? null),
		key:
			root === undefined
				? undefined
				: `${ctx.sessionManager.getSessionId()}:${root}`,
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
				branch[entry.rawIndex]?.type !== "compaction",
		);
}

export function project(
	branch: readonly SessionEntry[],
	projection: SessionProjection,
) {
	const indices = new Map(branch.map((entry, index) => [entry.id, index]));
	const commands = toolCommands(branch);
	const edited = new Set<string>();
	for (const entry of branch) {
		if (entry.type === "context_edit" && entry.replacement !== null) {
			edited.add(entry.targetId);
		}
	}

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
			.map(messageText)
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
		entries.push({
			id: source.id,
			kind,
			tokens: estimateTokens(text),
			...(toolCallIds.length === 0 ? {} : { toolCallIds }),
			...(toolCallId === undefined ? {} : { toolCallId }),
			...(edited.has(source.id) ? { offloaded: true } : {}),
			rawIndex,
			text,
			...(result?.toolName === undefined ? {} : { toolName: result.toolName }),
			...(toolCallId === undefined || !commands.has(toolCallId)
				? {}
				: { command: commands.get(toolCallId) }),
		});
	}
	return { entries, missingSources };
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

function toolCalls(message: AgentMessage) {
	return message.role === "assistant" && Array.isArray(message.content)
		? message.content.filter((block) => block.type === "toolCall")
		: [];
}

function toolCommands(branch: readonly SessionEntry[]): Map<string, string> {
	const commands = new Map<string, string>();
	for (const entry of branch) {
		if (entry.type !== "message") continue;
		for (const block of toolCalls(entry.message)) {
			const command = block.arguments?.command;
			if (typeof command === "string") commands.set(block.id, command);
		}
	}
	return commands;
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

export function contentText(content: unknown): string {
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
