import type {
	ContextEditEntry,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { EntryRole } from "../compaction/index.ts";
import type { BranchMessage } from "./branch.ts";
import {
	type ExtractedContent,
	estimateTokens,
	extractContent,
	stripSummaryShell,
} from "./text.ts";

const ROLES: Readonly<Record<string, EntryRole>> = {
	user: "user",
	assistant: "assistant",
	toolResult: "tool",
	bashExecution: "tool",
	custom: "user",
	branchSummary: "assistant",
	compactionSummary: "assistant",
};

const TURN_STARTS = new Set([
	"user",
	"bashExecution",
	"custom",
	"branchSummary",
	"compactionSummary",
]);

const EDITABLE = new Set(["user", "assistant", "toolResult", "custom"]);

interface MessageShape {
	role?: unknown;
	content?: unknown;
	command?: unknown;
	output?: unknown;
	toolName?: unknown;
}

function bashBody(message: MessageShape): ExtractedContent {
	const cmd = typeof message.command === "string" ? `$ ${message.command}` : "";
	const out = typeof message.output === "string" ? message.output : "";
	return {
		text: [cmd, out].filter((part) => part !== "").join("\n"),
		toolNames: ["bash"],
	};
}

function editContent(edit: ContextEditEntry): unknown {
	const raw = edit.replacement as unknown;
	if (typeof raw === "string") return raw;
	return typeof raw === "object" && raw !== null
		? (raw as { content?: unknown }).content
		: undefined;
}

/** 对齐 pi 1.8.0 buildContextEntries：找到最新 compaction 并截取活跃切片。 */
export function activeSlice(
	entries: readonly SessionEntry[],
	archiveNotice?: string,
): { active: SessionEntry[]; previousSummary?: string } {
	let latest = -1;
	for (let i = 0; i < entries.length; i += 1) {
		if (entries[i]?.type === "compaction") latest = i;
	}
	const compaction = latest >= 0 ? entries[latest] : undefined;
	if (compaction?.type !== "compaction") return { active: [...entries] };
	const cleaned = stripSummaryShell(compaction.summary, archiveNotice);
	const active: SessionEntry[] = [];
	if (compaction.firstKeptEntryId !== compaction.id) {
		let kept = false;
		for (let i = 0; i < latest; i += 1) {
			const entry = entries[i];
			if (entry === undefined) continue;
			if (entry.id === compaction.firstKeptEntryId) kept = true;
			const isSys =
				entry.type === "message" &&
				(entry.message as MessageShape).role === "system";
			if (kept && !isSys) active.push(entry);
		}
	}
	for (let i = latest + 1; i < entries.length; i += 1) {
		const entry = entries[i];
		if (entry !== undefined) active.push(entry);
	}
	return cleaned === "" ? { active } : { active, previousSummary: cleaned };
}

/** 按 pi 1.8.0 projectContextEntry 投影单条条目并应用最新 context_edit。 */
export function projectEntry(
	entry: SessionEntry,
	edit: ContextEditEntry | undefined,
): BranchMessage | undefined {
	if (edit?.replacement === null) return undefined;
	if (entry.type === "message") {
		const msg = entry.message as MessageShape;
		const rawRole = typeof msg.role === "string" ? msg.role : "";
		const body =
			edit !== undefined && EDITABLE.has(rawRole)
				? extractContent(editContent(edit))
				: rawRole === "bashExecution"
					? bashBody(msg)
					: extractContent(msg.content);
		const extra =
			rawRole === "toolResult" && typeof msg.toolName === "string"
				? msg.toolName.trim()
				: "";
		const toolNames =
			extra !== "" && !body.toolNames.includes(extra)
				? [...body.toolNames, extra]
				: body.toolNames;
		return {
			id: entry.id,
			role: ROLES[rawRole] ?? "other",
			text: body.text,
			toolNames,
			tokens: estimateTokens(body.text),
			turnStart: TURN_STARTS.has(rawRole),
		};
	}
	if (entry.type === "custom_message") {
		const body = extractContent(
			edit !== undefined ? editContent(edit) : entry.content,
		);
		return {
			id: entry.id,
			role: "user",
			text: body.text,
			toolNames: body.toolNames,
			tokens: estimateTokens(body.text),
			turnStart: true,
		};
	}
	if (entry.type === "branch_summary" && entry.summary !== "") {
		return {
			id: entry.id,
			role: "assistant",
			text: entry.summary,
			toolNames: [],
			tokens: estimateTokens(entry.summary),
			turnStart: true,
		};
	}
	return undefined;
}
