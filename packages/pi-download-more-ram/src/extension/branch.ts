import type {
	ContextEditEntry,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { EntryRole, HistoryEntry } from "../compaction/index.ts";
import type { TranscriptMessage } from "../summary/index.ts";
import { activeSlice, projectEntry } from "./projection.ts";
import { estimateTokens } from "./text.ts";

export { estimateTokens };

/** 一条分支条目在压缩与摘要眼里的纯正文视图；不含冷页渲染头。 */
export interface BranchMessage {
	id: string;
	role: EntryRole;
	text: string;
	toolNames: readonly string[];
	tokens: number;
	turnStart: boolean;
}

/** 分支投影结果：活跃条目序列与剥离外壳后的上代语义摘要。 */
export interface BranchProjection {
	messages: BranchMessage[];
	previousSummary?: string;
}

export interface ReadBranchOptions {
	archiveNotice?: string;
}

/**
 * 现读一条分支并投影为与 pi 1.8.0 一致的活跃视图。
 * 调用方每次都要现读，不缓存分支状态——/tree 之后同一 id 的内容可能已经变了。
 */
export function readBranch(
	entries: readonly SessionEntry[],
	options?: ReadBranchOptions,
): BranchProjection {
	const { active, previousSummary } = activeSlice(
		entries,
		options?.archiveNotice,
	);
	const edits = new Map<string, ContextEditEntry>();
	for (const entry of active) {
		if (entry.type === "context_edit") edits.set(entry.targetId, entry);
	}
	const messages: BranchMessage[] = [];
	for (const entry of active) {
		const projected = projectEntry(entry, edits.get(entry.id));
		if (projected !== undefined) messages.push(projected);
	}
	return previousSummary === undefined
		? { messages }
		: { messages, previousSummary };
}

/** 仅在冷页落盘时拼装角色与条目头；空正文返回空串，不产孤立标题。 */
export function renderMessage(message: BranchMessage): string {
	return message.text.trim() === ""
		? ""
		: `## ${message.role} ${message.id}\n\n${message.text}`;
}

export function historyOf(messages: readonly BranchMessage[]): HistoryEntry[] {
	return messages.map(({ id, role, tokens, turnStart }) => ({
		id,
		role,
		tokens,
		turnStart,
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
