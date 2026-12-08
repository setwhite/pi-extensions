import {
	type ArchivedPage,
	type PageKind,
	type PageTarget,
	sessionPagesDirectory,
	writePage,
} from "../cold-page/index.ts";
import { cleanTopic } from "../summary/index.ts";
import { type BranchMessage, renderMessage } from "./branch.ts";

/** 本次压缩落盘的全部冷页：目录、结构化索引与按条目查。 */
export interface Archive {
	directory: string;
	pages: ArchivedPage[];
	byEntry: Map<string, ArchivedPage>;
}

/** 一页一轮：按 turnStart 切候选条目，首组从第一条候选开始，顺序不动。 */
export function turnGroups(
	messages: readonly BranchMessage[],
): BranchMessage[][] {
	const groups: BranchMessage[][] = [];
	for (const message of messages) {
		if (message.turnStart || groups.length === 0) groups.push([message]);
		else groups.at(-1)?.push(message);
	}
	return groups;
}

function firstProseLine(text: string): string | undefined {
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (trimmed !== "" && !trimmed.startsWith("[toolCall:")) return trimmed;
	}
	return undefined;
}

function toolNamesOf(messages: readonly BranchMessage[]): string[] {
	const names: string[] = [];
	const seen = new Set<string>();
	for (const message of messages) {
		for (const name of message.toolNames) {
			if (name === "" || seen.has(name)) continue;
			seen.add(name);
			names.push(name);
		}
	}
	return names;
}

/**
 * 一页的 topic：优先取首条非空用户或助手正文首行；
 * 纯工具轮无正文时从 toolNames 生成 `tool: a, b`，不再退化为 archived history。
 */
function topicOf(messages: readonly BranchMessage[]): string {
	for (const message of messages) {
		if (message.role !== "user" && message.role !== "assistant") continue;
		const line = firstProseLine(message.text);
		if (line !== undefined) return cleanTopic(line);
	}
	const tools = toolNamesOf(messages);
	if (tools.length > 0) return cleanTopic(`tool: ${tools.join(", ")}`);
	for (const message of messages) {
		const line = message.text.split("\n").find((part) => part.trim() !== "");
		if (line !== undefined) return cleanTopic(line);
	}
	return "archived history";
}

function pageOf(
	page: string,
	kind: PageKind,
	messages: readonly BranchMessage[],
): ArchivedPage {
	return {
		path: page,
		kind,
		topic: topicOf(messages),
		entryIds: messages.map((message) => message.id),
		tokens: messages.reduce((total, message) => total + message.tokens, 0),
	};
}

/**
 * 把切点前的候选按轮写进冷页，再把热区里要替换的条目按条写一份。
 * 按纯正文 text 判空：整轮纯正文为空时跳过落盘，渲染头仅在写盘时拼装。
 */
export async function archiveBranch(
	agentDir: string,
	sessionId: string,
	candidates: readonly BranchMessage[],
	edits: readonly BranchMessage[],
): Promise<Archive> {
	const directory = sessionPagesDirectory(agentDir, sessionId);
	const pages: ArchivedPage[] = [];
	const byEntry = new Map<string, ArchivedPage>();
	const write = async (
		kind: PageKind,
		entryId: string,
		content: string,
		messages: readonly BranchMessage[],
	): Promise<void> => {
		const target: PageTarget = { agentDir, sessionId, kind, entryId, content };
		const files = await writePage(target);
		const page = pageOf(files.page, kind, messages);
		pages.push(page);
		for (const message of messages) byEntry.set(message.id, page);
	};
	for (const group of turnGroups(candidates)) {
		const nonEmpty = group.filter((message) => message.text.trim() !== "");
		const first = group[0];
		if (nonEmpty.length === 0 || first === undefined) continue;
		const content = nonEmpty.map(renderMessage).join("\n\n");
		await write("turn", first.id, content, group);
	}
	for (const message of edits) {
		if (message.text.trim() === "") continue;
		await write("entry", message.id, renderMessage(message), [message]);
	}
	return { directory, pages, byEntry };
}
