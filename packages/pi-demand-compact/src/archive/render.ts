import type {
	ContextEditEntry,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";

export type ArchivedEntry = {
	readonly id: string;
	readonly index: number;
	readonly role: string;
	readonly kind: "user" | "assistant" | "tool" | "other";
	readonly text: string;
};

export type RetainedUser = {
	readonly id: string;
	/** 该消息标题在归档中的行号，从 1 起。 */
	readonly line: number;
	readonly text: string;
	readonly truncated: boolean;
};

export type ArchiveBuild = {
	readonly entries: readonly ArchivedEntry[];
	readonly text: string;
	readonly readback: Readback;
};

/** 回读的全部内容，除归档路径外。 */
export type Readback = {
	readonly users: readonly RetainedUser[];
	/** 预算放不下的更早请求数。 */
	readonly omittedUsers: number;
	readonly changedFiles: readonly string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function contentText(content: unknown, includeThinking: boolean): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (!isRecord(block)) continue;
		const type = block.type;
		if (type === "text" && typeof block.text === "string") {
			parts.push(block.text);
		} else if (type === "thinking" && includeThinking) {
			if (typeof block.thinking === "string") parts.push(block.thinking);
			else if (typeof block.text === "string") parts.push(block.text);
		} else if (type === "toolCall") {
			const name = typeof block.name === "string" ? block.name : "unknown";
			const id = typeof block.id === "string" ? block.id : "?";
			parts.push(
				[
					`tool call ${name} (id=${id})`,
					...argumentLines(block.arguments ?? {}),
				].join("\n"),
			);
		} else if (type === "image") {
			parts.push("[image]");
		}
	}
	return parts.filter((part) => part !== "").join("\n");
}

/**
 * 每个叶子值一段，多行文本保留换行。整段 JSON 会把写入的文件压成一行，
 * `grep` 命中即整屏，超过 `read` 单行上限时还读不出来。
 */
function argumentLines(value: unknown, path = ""): string[] {
	if (typeof value === "object" && value !== null) {
		const items = Array.isArray(value)
			? value.map((item, i) => [`${path}[${i}]`, item] as const)
			: Object.entries(value).map(
					([key, item]) => [path ? `${path}.${key}` : key, item] as const,
				);
		if (items.length > 0 || path === "")
			return items.flatMap(([key, item]) => argumentLines(item, key));
	}
	if (typeof value !== "string") return [`${path}: ${JSON.stringify(value)}`];
	return [value.includes("\n") ? `${path}:\n${value}` : `${path}: ${value}`];
}

function renderEntry(
	entry: SessionEntry,
	includeThinking: boolean,
	replacement?: ContextEditEntry["replacement"],
): ArchivedEntry | undefined {
	if (replacement === null) return undefined;
	if (entry.type === "message") {
		const message = entry.message;
		const role = message.role;
		if (role === "system") return undefined;
		const content =
			replacement?.content ??
			("content" in message ? message.content : undefined);
		let label: string = role;
		let body = "";
		if (role === "toolResult") {
			const callId =
				typeof message.toolCallId === "string" ? message.toolCallId : "?";
			const toolName =
				typeof message.toolName === "string" ? message.toolName : "?";
			const isError = message.isError === true;
			label = `tool result (${toolName}, call=${callId}${isError ? ", error" : ""})`;
			body = contentText(content, includeThinking);
			if (!body.trim()) body = "[no output]";
		} else if (role === "bashExecution") {
			if (message.excludeFromContext) return undefined;
			const exit =
				typeof message.exitCode === "number" ? String(message.exitCode) : "?";
			const flags = [
				message.cancelled === true ? "cancelled" : "",
				message.truncated === true ? "truncated" : "",
			].filter(Boolean);
			label = `bash (exit=${exit}${flags.length ? `, ${flags.join(", ")}` : ""})`;
			const command =
				typeof message.command === "string" ? `$ ${message.command}\n` : "";
			body = command + (message.output || "[no output]");
			if (message.truncated && message.fullOutputPath) {
				body += `\nFull output: ${message.fullOutputPath}`;
			}
		} else {
			body = contentText(content, includeThinking);
		}
		if (body.trim() === "") return undefined;
		return {
			id: entry.id,
			index: -1,
			role: label,
			kind:
				role === "user"
					? "user"
					: role === "assistant"
						? "assistant"
						: role === "toolResult"
							? "tool"
							: "other",
			text: body,
		};
	}

	if (entry.type === "custom_message") {
		const body = contentText(
			replacement?.content ?? entry.content,
			includeThinking,
		);
		if (body.trim() === "") return undefined;
		return {
			id: entry.id,
			index: -1,
			role: `custom (${entry.customType})`,
			kind: "other",
			text: body,
		};
	}

	return undefined;
}

/** 编辑可以在切点后追加；先查看整条分支，再按原消息位置生成快照。 */
export function visibleEntries(
	branch: readonly SessionEntry[],
	includeThinking: boolean,
	end = branch.length,
): ArchivedEntry[] {
	const edits = new Map<string, ContextEditEntry["replacement"]>();
	for (const entry of branch) {
		if (entry.type === "context_edit")
			edits.set(entry.targetId, entry.replacement);
	}
	const entries: ArchivedEntry[] = [];
	for (const [index, entry] of branch.entries()) {
		if (index >= end) break;
		const rendered = renderEntry(entry, includeThinking, edits.get(entry.id));
		if (rendered) entries.push({ ...rendered, index });
	}
	return entries;
}

const TRUNCATED = "[truncated; see archive]";

/** 从新到旧选取。单条超长只截它自己，不挤掉更早的请求；总预算不足一条时停止，不跳过缺口。 */
export function selectRetainedUsers(
	users: readonly Omit<RetainedUser, "truncated">[],
	perMessageTokens: number,
	totalTokens: number,
): RetainedUser[] {
	if (perMessageTokens <= 0 || totalTokens <= 0) return [];
	const selected: RetainedUser[] = [];
	let remaining = totalTokens;
	for (const user of users.toReversed()) {
		const cap = Math.min(perMessageTokens, remaining);
		if (cap <= 0) break;
		const truncated = user.text.length > cap * 4;
		if (truncated && cap < perMessageTokens && selected.length > 0) break;
		const text = truncated ? truncate(user.text, cap * 4) : user.text;
		selected.unshift({ ...user, text, truncated });
		remaining -= Math.ceil(text.length / 4);
	}
	return selected;
}

function truncate(text: string, maxChars: number): string {
	const marker = ` … ${TRUNCATED}`;
	return maxChars > marker.length
		? text.slice(0, maxChars - marker.length) + marker
		: text.slice(0, maxChars);
}

/** 归档正文，以及每条消息标题的行号。 */
export function renderArchive(
	entries: readonly ArchivedEntry[],
	cutId: string,
): { text: string; lines: ReadonlyMap<string, number> } {
	const parts = [
		"# Archived conversation",
		"",
		`Entries before ${cutId}, chronological.`,
		"",
	];
	const lines = new Map<string, number>();
	let next = parts.length + 1;
	for (const entry of entries) {
		lines.set(entry.id, next);
		parts.push(`## [${entry.id}] ${entry.role}`, "", entry.text, "");
		next += 3 + entry.text.split("\n").length;
	}
	return { text: parts.join("\n"), lines };
}

const MAX_CHANGED_FILES = 40;

export function renderReadback(
	archivePath: string,
	{ users, omittedUsers, changedFiles }: Readback,
): string {
	const lines = [
		"## Readback",
		"",
		"Older conversation archived as plaintext:",
		"",
		archivePath.replaceAll("\\", "/"),
		"",
		"Read or search it for earlier context if needed.",
		"",
	];
	if (changedFiles.length > 0) {
		const shown = changedFiles.slice(-MAX_CHANGED_FILES);
		const hidden = changedFiles.length - shown.length;
		lines.push(
			"## Files written or edited so far",
			"",
			...shown.map((path) => `- ${path}`),
			...(hidden > 0 ? [`(${hidden} earlier files omitted)`] : []),
			"",
		);
	}
	lines.push("## Earlier user requests", "");
	if (users.length === 0) {
		lines.push("(no archived user request was retained)", "");
		return lines.join("\n");
	}
	lines.push(
		"Oldest first, possibly already done. L<n> is the line in the archive.",
		"",
	);
	if (omittedUsers > 0)
		lines.push(`(${omittedUsers} older requests omitted; see archive)`, "");
	for (const user of users) {
		const note =
			user.truncated && !user.text.endsWith(TRUNCATED) ? ` ${TRUNCATED}` : "";
		lines.push(`[L${user.line}] ${user.text}${note}`, "");
	}
	return lines.join("\n");
}

/** 成功的 write / edit 路径，按最后一次改动排序。codemode 的内层调用记在外层结果上。 */
function changedFiles(entries: readonly SessionEntry[]): string[] {
	const files = new Set<string>();
	const calls = new Map<string, { name: string; arguments?: unknown }>();
	const add = (call: { name: string; arguments?: unknown } | undefined) => {
		if (call?.name !== "write" && call?.name !== "edit") return;
		if (!isRecord(call.arguments)) return;
		const { path } = call.arguments;
		if (typeof path !== "string" || path === "") return;
		files.delete(path);
		files.add(path);
	};
	for (const entry of entries) {
		if (entry.type !== "message") continue;
		const { message } = entry;
		if (message.role === "assistant") {
			for (const block of message.content)
				if (block.type === "toolCall") calls.set(block.id, block);
		} else if (message.role === "toolResult") {
			if (!message.isError) add(calls.get(message.toolCallId));
			for (const call of message.nestedCalls?.calls ?? [])
				if (call.status === "ok") add(call);
		}
	}
	return [...files];
}

export function buildArchive(
	branch: readonly SessionEntry[],
	cutId: string,
	options: {
		readonly stripThinking: boolean;
		readonly userTokens: number;
		readonly userTotalTokens: number;
	},
): ArchiveBuild {
	const cutIndex = branch.findIndex((entry) => entry.id === cutId);
	if (cutIndex < 0) throw new Error(`Unknown compaction cut entry: ${cutId}`);
	const entries = visibleEntries(branch, !options.stripThinking, cutIndex);
	const { text, lines } = renderArchive(entries, cutId);
	const requests = entries
		.filter((entry) => entry.kind === "user")
		.map(({ id, text }) => ({ id, text, line: lines.get(id) ?? 1 }));
	const users = selectRetainedUsers(
		requests,
		options.userTokens,
		options.userTotalTokens,
	);
	return {
		entries,
		text,
		readback: {
			users,
			omittedUsers: requests.length - users.length,
			changedFiles: changedFiles(branch.slice(0, cutIndex)),
		},
	};
}
