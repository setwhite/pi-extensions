import {
	contentFingerprint,
	type PageTarget,
	writePage,
} from "../cold-page/index.ts";
import type { BranchMessage } from "./branch.ts";

/** 一份落盘冷页：key 是预温暖存的主键，path 是指针里要写的绝对路径。 */
export interface ArchivedPage {
	key: string;
	path: string;
}

/** 预温暖存与原件同主键：条目 ID 加内容指纹，同内容重算得到同一个 key。 */
export async function pageKey(
	entryId: string,
	content: string,
): Promise<string> {
	return `${entryId}-${await contentFingerprint(content)}`;
}

/**
 * 把一批分支条目写进冷页，返回 条目 ID → 落盘结果。
 * 空正文的条目不落盘：没有可读原文的页面不写指针，免得把一条空历史指向空文件。
 */
export async function archiveBranch(
	agentDir: string,
	sessionId: string,
	messages: readonly BranchMessage[],
): Promise<Map<string, ArchivedPage>> {
	const pages = new Map<string, ArchivedPage>();
	for (const message of messages) {
		if (message.text === "") continue;
		const target: PageTarget = {
			agentDir,
			sessionId,
			entryId: message.id,
			content: message.content,
		};
		const files = await writePage(target);
		pages.set(message.id, {
			key: await pageKey(message.id, message.content),
			path: files.page,
		});
	}
	return pages;
}
