import { DEFAULTS } from "../config/index.ts";

/** 工具调用参数的精简上限：保留可读语义，避免大段入参撑爆摘要与估算。 */
const ARG_LIMIT = 120;
const SHELL_HEADING = /^##\s+(?:pages|workspace|git status)\s*$/i;
const ANY_HEADING = /^##\s+/;
/** CJK 字符与全角标点：一个字符约一个 token。 */
const CJK =
	/[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff01-\uff60]/g;

export interface ExtractedContent {
	text: string;
	toolNames: string[];
}

/** 估算口径：CJK 一字约 1 token，其余约 4 字符 1 token。 */
export function estimateTokens(text: string): number {
	const cjk = text.match(CJK)?.length ?? 0;
	return cjk + Math.ceil((text.length - cjk) / 4);
}

function compactArgs(raw: unknown): string {
	if (raw === undefined || raw === null) return "";
	let encoded: string;
	if (typeof raw === "string") encoded = raw.trim();
	else if (typeof raw === "object") {
		if (Object.keys(raw as Record<string, unknown>).length === 0) return "";
		try {
			encoded = JSON.stringify(raw);
		} catch {
			return "";
		}
	} else encoded = String(raw);
	const single = encoded.replace(/\s+/g, " ").trim();
	if (single === "") return "";
	const chars = Array.from(single);
	return chars.length <= ARG_LIMIT
		? single
		: `${chars.slice(0, ARG_LIMIT - 1).join("")}…`;
}

/** 从宿主消息的 content 里取纯文本：字符串与文本块数组都认，思考与工具调用跳过。 */
export function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content) {
		if (typeof block === "string") {
			parts.push(block);
			continue;
		}
		if (typeof block !== "object" || block === null) continue;
		const { type, text } = block as { type?: unknown; text?: unknown };
		if (typeof text !== "string") continue;
		if (type !== undefined && type !== "text") continue;
		parts.push(text);
	}
	return parts.join("\n");
}

/** 提取正文与工具名：text 块原样保留，toolCall 压成 `[toolCall: name] <精简参数>`。 */
export function extractContent(content: unknown): ExtractedContent {
	if (typeof content === "string") return { text: content, toolNames: [] };
	if (!Array.isArray(content)) return { text: "", toolNames: [] };
	const parts: string[] = [];
	const toolNames: string[] = [];
	for (const block of content) {
		if (typeof block === "string") {
			parts.push(block);
			continue;
		}
		if (typeof block !== "object" || block === null) continue;
		const item = block as {
			type?: unknown;
			text?: unknown;
			name?: unknown;
			arguments?: unknown;
		};
		if (
			typeof item.text === "string" &&
			(item.type === undefined || item.type === "text")
		) {
			parts.push(item.text);
		} else if (item.type === "toolCall" && typeof item.name === "string") {
			const name = item.name.trim();
			if (name === "") continue;
			if (!toolNames.includes(name)) toolNames.push(name);
			const args = compactArgs(item.arguments);
			parts.push(
				args === "" ? `[toolCall: ${name}]` : `[toolCall: ${name}] ${args}`,
			);
		}
	}
	return { text: parts.join("\n"), toolNames };
}

function stripLeadingNotices(body: string, notices: readonly string[]): string {
	let rest = body.trimStart();
	let matched = true;
	while (matched) {
		matched = false;
		for (const notice of notices) {
			if (rest === notice) return "";
			if (rest.startsWith(`${notice}\n`)) {
				rest = rest.slice(notice.length + 1).trimStart();
				matched = true;
				break;
			}
		}
	}
	return rest;
}

/** 剥离上代压缩摘要的模板外壳（archiveNotice、## Pages、## Workspace / ## Git status）。 */
export function stripSummaryShell(
	summary: string,
	archiveNotice?: string,
): string {
	const raw = [DEFAULTS.guidance.archiveNotice, archiveNotice];
	const notices = [
		...new Set(
			raw
				.map((value) => value?.replaceAll("\r\n", "\n").trim() ?? "")
				.filter((value) => value !== ""),
		),
	].sort((a, b) => b.length - a.length);
	const body = stripLeadingNotices(summary.replaceAll("\r\n", "\n"), notices);
	const kept: string[] = [];
	let skipping = false;
	for (const line of body.split("\n")) {
		const trimmed = line.trim();
		if (ANY_HEADING.test(trimmed)) {
			skipping = SHELL_HEADING.test(trimmed);
			if (skipping) continue;
		}
		if (!skipping) kept.push(line);
	}
	return kept
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}
