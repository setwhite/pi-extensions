import type {
	ExtensionContext,
	SessionEntry,
	SessionProjection,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { estimateTokens } from "../pages/index.ts";
import type { PlanEntry } from "../plan/index.ts";
import { log } from "./status.ts";
import { firstLine, isRecord } from "./text.ts";
import type { AgentMessage, BranchView, ViewEntry } from "./types.ts";

export function projectBranch(ctx: ExtensionContext, config: Config) {
	const branch = ctx.sessionManager.getBranch();
	const view = project(branch, ctx.sessionManager.buildSessionProjection());
	if (view.missingSources > 0) {
		log(
			ctx,
			config,
			"debug",
			`projection entries skipped for missing branch index: ${view.missingSources}`,
		);
	}
	return { branch, view };
}

export function project(
	branch: readonly SessionEntry[],
	projection: SessionProjection,
): BranchView {
	const indices = new Map(branch.map((entry, index) => [entry.id, index]));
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
		if (kind === "user") task = firstLine(text) || task;
		const toolCallIds = projected.messages.flatMap((message) =>
			toolCalls(message).map((call) => call.id),
		);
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
			rawIndex,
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
	return { entries, byId, missingSources };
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
