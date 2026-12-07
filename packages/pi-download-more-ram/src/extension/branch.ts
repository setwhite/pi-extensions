import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { EntryRole, HistoryEntry } from "../compaction/index.ts";
import type { TranscriptMessage } from "../summary/index.ts";
import { textOf } from "./text.ts";

/** CJK 字符与全角标点：一个字符约一个 token。 */
const CJK =
	/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff01-\uff60]/g;

/**
 * 估算口径：CJK 一字约 1 token，其余约 4 字符 1 token。
 * 中文按 chars / 4 会把用量压到四分之一，水位线与热区都会判早。
 * 工具调用参数与思考块不计入：宁可低估，也不读整段原文。
 */
export function estimateTokens(text: string): number {
	const cjk = text.match(CJK)?.length ?? 0;
	return cjk + Math.ceil((text.length - cjk) / 4);
}

/** 一条分支条目在压缩与摘要眼里的样子；content 是写进冷页的可读 Markdown。 */
export interface BranchMessage {
	id: string;
	role: EntryRole;
	text: string;
	content: string;
	tokens: number;
	turnStart: boolean;
}

const ROLES: Readonly<Record<string, EntryRole>> = {
	user: "user",
	assistant: "assistant",
	toolResult: "tool",
	bashExecution: "tool",
	custom: "user",
	branchSummary: "assistant",
	compactionSummary: "assistant",
};

interface MessageShape {
	role?: unknown;
	content?: unknown;
	command?: unknown;
	output?: unknown;
}

function roleOf(raw: unknown): EntryRole {
	return typeof raw === "string" ? (ROLES[raw] ?? "other") : "other";
}

/** bash 执行记录在 command/output 里，其余角色在 content 里。 */
function bodyOf(message: MessageShape): string {
	if (message.role !== "bashExecution") return textOf(message.content);
	const command =
		typeof message.command === "string" ? `$ ${message.command}` : "";
	const output = typeof message.output === "string" ? message.output : "";
	return [command, output].filter((part) => part !== "").join("\n");
}

/**
 * 只认最新一条 compaction：它之前的历史已经被换出窗口，留在分支文件里但不是活跃上下文。
 * 不这么裁，压过一次的分支每回合都会被重新规划一次。
 */
function livePath(entries: readonly SessionEntry[]): readonly SessionEntry[] {
	let latest = -1;
	for (let index = 0; index < entries.length; index += 1) {
		if (entries[index]?.type === "compaction") latest = index;
	}
	if (latest < 0) return entries;
	const entry = entries[latest];
	const keptId =
		entry?.type === "compaction" ? entry.firstKeptEntryId : undefined;
	const start = entries.findIndex((candidate) => candidate.id === keptId);
	return start < 0 ? entries.slice(latest) : entries.slice(start);
}

/**
 * 现读一条分支：只有 message 条目进上下文，state 条目（模型切换、标签等）不产文字。
 * 调用方每次都要重新调它，不缓存分支状态——/tree 之后同一 id 的内容可能已经变了。
 */
export function readBranch(entries: readonly SessionEntry[]): BranchMessage[] {
	const messages: BranchMessage[] = [];
	for (const entry of livePath(entries)) {
		if (entry.type !== "message") continue;
		const message = entry.message as MessageShape;
		const role = roleOf(message.role);
		const text = bodyOf(message);
		messages.push({
			id: entry.id,
			role,
			text,
			content: `## ${role} ${entry.id}\n\n${text}`,
			tokens: estimateTokens(text),
			turnStart: message.role === "user",
		});
	}
	return messages;
}

export function historyOf(messages: readonly BranchMessage[]): HistoryEntry[] {
	return messages.map((message) => ({
		id: message.id,
		role: message.role,
		tokens: message.tokens,
		turnStart: message.turnStart,
	}));
}

export function transcriptOf(
	messages: readonly BranchMessage[],
): TranscriptMessage[] {
	return messages
		.filter((message) => message.role !== "other" && message.text !== "")
		.map((message) => ({
			role: message.role as TranscriptMessage["role"],
			text: message.text,
			tokens: message.tokens,
		}));
}
