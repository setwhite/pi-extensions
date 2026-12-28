import type { SessionEntry } from "@earendil-works/pi-coding-agent";

export type ArchivedEntry = {
	readonly id: string;
	readonly index: number;
	readonly role: string;
	readonly kind: "user" | "assistant" | "tool" | "other";
	readonly text: string;
};

export type RetainedUser = {
	readonly id: string;
	readonly text: string;
	readonly truncated: boolean;
};

export type ArchiveBuild = {
	readonly entries: readonly ArchivedEntry[];
	readonly text: string;
	readonly retainedUsers: readonly RetainedUser[];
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
			const args = JSON.stringify(block.arguments ?? {});
			parts.push(`tool call ${name} (id=${id}): ${args}`);
		} else if (type === "image") {
			parts.push("[image]");
		}
	}
	return parts.filter((part) => part !== "").join("\n");
}

function renderEntry(
	entry: SessionEntry,
	includeThinking: boolean,
): ArchivedEntry | undefined {
	if (entry.type === "message") {
		const message = entry.message as unknown as Record<string, unknown>;
		const role = typeof message.role === "string" ? message.role : "unknown";
		const content = message.content;
		let label = role;
		let body = "";
		if (role === "toolResult") {
			const callId =
				typeof message.toolCallId === "string" ? message.toolCallId : "?";
			const toolName =
				typeof message.toolName === "string" ? message.toolName : "?";
			const isError = message.isError === true;
			label = `tool result (${toolName}, call=${callId}${isError ? ", error" : ""})`;
			body = contentText(content, includeThinking);
		} else if (role === "bashExecution") {
			const exit =
				typeof message.exitCode === "number" ? String(message.exitCode) : "?";
			const flags = [
				message.cancelled === true ? "cancelled" : "",
				message.truncated === true ? "truncated" : "",
			].filter(Boolean);
			label = `bash (exit=${exit}${flags.length ? `, ${flags.join(", ")}` : ""})`;
			const command =
				typeof message.command === "string" ? `$ ${message.command}\n` : "";
			body = command + contentText(content, includeThinking);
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
		const body = contentText(entry.content, includeThinking);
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

/** 当前分支按顺序保留的原始消息；跳过非消息记录，不做任何历史处理。 */
export function visibleEntries(
	branch: readonly SessionEntry[],
	includeThinking: boolean,
): ArchivedEntry[] {
	const entries: ArchivedEntry[] = [];
	branch.forEach((entry, index) => {
		const rendered = renderEntry(entry, includeThinking);
		if (rendered) entries.push({ ...rendered, index });
	});
	return entries;
}

export function selectRetainedUsers(
	entries: readonly ArchivedEntry[],
	perMessageTokens: number,
	totalTokens: number,
): RetainedUser[] {
	if (perMessageTokens <= 0 || totalTokens <= 0) return [];
	const users = entries.filter((entry) => entry.kind === "user");
	const selected: RetainedUser[] = [];
	let remaining = totalTokens;
	for (let index = users.length - 1; index >= 0; index -= 1) {
		const entry = users[index];
		if (!entry || remaining <= 0) break;
		const maxChars = Math.min(perMessageTokens, remaining) * 4;
		if (entry.text.length <= maxChars) {
			selected.unshift({
				id: entry.id,
				text: entry.text,
				truncated: false,
			});
			remaining -= Math.ceil(entry.text.length / 4);
		} else if (selected.length === 0) {
			const marker = " … [truncated; see archive]";
			const text =
				maxChars > marker.length
					? entry.text.slice(0, maxChars - marker.length) + marker
					: entry.text.slice(0, maxChars);
			selected.unshift({ id: entry.id, text, truncated: true });
			remaining = 0;
		} else {
			break;
		}
	}
	return selected;
}

export function renderArchive(
	entries: readonly ArchivedEntry[],
	cutId: string,
): string {
	const lines = [
		"# Archived conversation",
		"",
		`Entries before ${cutId}, chronological.`,
		"",
	];
	for (const entry of entries) {
		lines.push(`## [${entry.id}] ${entry.role}`, "", entry.text, "");
	}
	return lines.join("\n");
}

export function renderReadback(
	archivePath: string,
	retainedUsers: readonly RetainedUser[],
	entryCount: number,
): string {
	const path = archivePath.replaceAll("\\", "/");
	const lines = [
		"## Readback",
		"",
		"Earlier conversation before the retained recent messages is archived as plaintext:",
		"",
		path,
		"",
		"Use read or grep on that file if earlier decisions, tool results, or evidence are needed.",
		`Archived entries: ${entryCount}.`,
		"",
		"## Retained user requests",
		"",
	];
	if (retainedUsers.length === 0) {
		lines.push("(no archived user request was retained)", "");
	} else {
		for (const user of retainedUsers) {
			lines.push(`### [${user.id}]`, "", user.text, "");
		}
	}
	return lines.join("\n");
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
	const visible = visibleEntries(branch, !options.stripThinking);
	const entries = visible.filter((entry) => entry.index < cutIndex);
	const retainedUsers = selectRetainedUsers(
		entries,
		options.userTokens,
		options.userTotalTokens,
	);
	return {
		entries,
		text: renderArchive(entries, cutId),
		retainedUsers,
	};
}
