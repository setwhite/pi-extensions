import {
	type ArchivedPage,
	contentFingerprint,
	type PageKind,
	type PageTarget,
	sessionPagesDirectory,
	writePage,
} from "../cold-page/index.ts";
import { cleanTopic } from "../summary/index.ts";
import type { BranchMessage } from "./branch.ts";

/** 本次压缩落盘的全部冷页：目录、结构化索引与按条目查。 */
export interface Archive {
	directory: string;
	pages: ArchivedPage[];
	byEntry: Map<string, ArchivedPage>;
}

/** 预温暖存与原件同主键：条目 ID 加内容指纹，同内容重算得到同一个 key。 */
export async function pageKey(
	entryId: string,
	content: string,
): Promise<string> {
	return `${entryId}-${await contentFingerprint(content)}`;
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

/** 一页的 topic：该页首条非空正文的首行，折叠空白并按码点截断。 */
function topicOf(messages: readonly BranchMessage[]): string {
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
 * 同一 entryId 只会有一种语义：轮页锚定该轮首条，条页只给 context_edit。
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
		const content = group
			.map((message) => message.content)
			.filter((body) => body !== "")
			.join("\n\n");
		const first = group[0];
		if (content === "" || first === undefined) continue;
		await write("turn", first.id, content, group);
	}
	for (const message of edits) {
		if (message.text === "") continue;
		await write("entry", message.id, message.content, [message]);
	}
	return { directory, pages, byEntry };
}
