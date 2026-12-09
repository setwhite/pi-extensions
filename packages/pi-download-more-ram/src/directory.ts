/** 目录的纯逻辑：页清单、尾部指令、模型输出解析、两行式渲染与旧行继承。 */

export type PageListEntry = {
	readonly number: number;
	readonly from: number;
	readonly to: number;
	readonly task: string;
	/** 页内每条 user 消息的首行；渲染时按 maxAnchorChars 截断。 */
	readonly anchors: readonly string[];
	readonly tools: readonly string[];
	/** 上一页的页号；缺省取 number - 1。 */
	readonly previous?: number;
};

export type PageRef = {
	readonly number: number;
	readonly from: number;
	readonly to: number;
	readonly task: string;
	/** 绝对路径；渲染前统一成正斜杠。 */
	readonly path: string;
	/** 页内 user 首句；旧页可能缺失，预热时从文件补。 */
	readonly anchors?: readonly string[];
	/** 页内工具名；旧页可能缺失，预热时从文件补。 */
	readonly tools?: readonly string[];
};

export type DirectoryPointer = {
	readonly when: string;
	readonly path: string;
};

export type DirectoryGroup = {
	/** 组覆盖的页范围，起点与终点都必须在页清单里。 */
	readonly from: number;
	readonly to: number;
	readonly topic: string;
	readonly pointers: readonly DirectoryPointer[];
};

export type DirectoryPrompts = {
	readonly pagesHeader: string;
	readonly pointer: string;
};

export type ParsedDirectory = {
	readonly groups: readonly DirectoryGroup[];
	readonly dropped: number;
};

export type TailUserMessage = {
	role: "user";
	content: string;
	timestamp: number;
};

const ANCHOR_SHOWN = 3;
const HEADER = /^p(\d+)(?:-(?:p)?(\d+))?\s+(\S.*)$/;
const POINTER = /^>\s*(.+)\s+->\s+(\S+)\s*$/;
const PAGE_REF = /^p?(\d+)(?:-(?:p)?(\d+))?$/;

/** 每页一行：页号、轮次范围、anchor 与工具名。 */
export function renderPageList(
	pages: readonly PageListEntry[],
	maxAnchorChars: number,
): string[] {
	return pages.map((page, index) => {
		const anchors = page.anchors
			.map(firstLine)
			.filter((anchor) => anchor !== "")
			.map((anchor) => truncate(anchor, maxAnchorChars));
		const anchorPart =
			anchors.length === 0
				? continuation(page, pages[index - 1])
				: userPart(anchors);
		const tools = [...new Set(page.tools.filter((tool) => tool !== ""))];
		const toolPart = tools.length === 0 ? "" : `  tools: ${tools.join(", ")}`;
		return `p${pad(page.number)}  t${page.from}-${page.to}  ${anchorPart}${toolPart}`;
	});
}

function continuation(
	page: PageListEntry,
	previous: PageListEntry | undefined,
): string {
	const previousNumber = page.previous ?? previous?.number ?? page.number - 1;
	const task = firstLine(page.task);
	const bracket = task === "" ? "" : `[${task}]`;
	return previousNumber > 0
		? `cont. p${pad(previousNumber)}${task === "" ? "" : ` ${bracket}`}`
		: bracket;
}

function userPart(anchors: readonly string[]): string {
	const shown = anchors.slice(0, ANCHOR_SHOWN).join("; ");
	const omitted = anchors.length - ANCHOR_SHOWN;
	return omitted > 0 ? `u: ${shown} +${omitted}` : `u: ${shown}`;
}

/** 尾部指令：页清单夹在固定头与固定输出契约之间。 */
export function buildTailInstruction(pageLines: readonly string[]): string {
	return [
		"Pages:",
		...pageLines,
		"",
		"Output groups only:",
		"<pages> <topic>",
		"> <when> -> <page>",
		"Pages = single page or range.",
	].join("\n");
}

/** 复用前缀：原数组逐字节不变，只在末尾追加一条 user。 */
export function withTailInstruction<T>(
	messages: readonly T[],
	instruction: string,
	timestamp: number,
): [...T[], TailUserMessage] {
	return [...messages, { role: "user", content: instruction, timestamp }];
}

/**
 * 只认 p<span> 与 p<span>-p<span> 两种页引用。整组任何一个字段不合格就整组丢弃，
 * 全空时用首页的任务行兜底，保证目录至少有一个入口。
 */
export function parseDirectory(
	text: string,
	pages: readonly PageRef[],
	maxPointerChars: number,
): ParsedDirectory {
	const pageMap = new Map(pages.map((page) => [page.number, page]));
	const groups: DirectoryGroup[] = [];
	let dropped = 0;
	let current: MutableGroup | undefined;

	const flush = (): void => {
		if (current === undefined) return;
		if (current.valid && current.pointers.length > 0) {
			groups.push({
				from: current.from,
				to: current.to,
				topic: current.topic,
				pointers: current.pointers,
			});
		} else {
			dropped += 1;
		}
		current = undefined;
	};

	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (line === "") continue;

		const header = HEADER.exec(line);
		if (header !== null) {
			flush();
			const from = Number(header[1]);
			const to = header[2] === undefined ? from : Number(header[2]);
			const topic = header[3]?.trim() ?? "";
			current = {
				from,
				to,
				topic,
				pointers: [],
				valid:
					from <= to &&
					pageMap.has(from) &&
					pageMap.has(to) &&
					topic !== "" &&
					chars(topic) <= maxPointerChars,
			};
			continue;
		}

		if (current === undefined) continue;
		if (!line.startsWith(">")) continue;

		const pointer = POINTER.exec(line);
		const ref = pointer === null ? undefined : pageRef(pointer[2] ?? "");
		const when = pointer?.[1]?.trim() ?? "";
		const page = ref === undefined ? undefined : pageMap.get(ref.from);
		if (
			pointer === null ||
			ref === undefined ||
			page === undefined ||
			!pageMap.has(ref.to) ||
			when === "" ||
			chars(when) > maxPointerChars
		) {
			current.valid = false;
			continue;
		}
		current.pointers.push({ when, path: slash(page.path) });
	}
	flush();

	if (groups.length > 0) return { groups, dropped };
	const fallback = fallbackGroup(pages, maxPointerChars);
	return fallback === undefined
		? { groups: [], dropped }
		: { groups: [fallback], dropped };
}

type MutableGroup = {
	from: number;
	to: number;
	topic: string;
	pointers: DirectoryPointer[];
	valid: boolean;
};

function fallbackGroup(
	pages: readonly PageRef[],
	maxPointerChars: number,
): DirectoryGroup | undefined {
	const first = [...pages].sort((left, right) => left.number - right.number)[0];
	if (first === undefined) return undefined;
	const task = firstLine(first.task);
	const topic = truncate(task === "" ? "工具结果" : task, maxPointerChars);
	return {
		from: first.number,
		to: first.number,
		topic,
		pointers: [{ when: topic, path: slash(first.path) }],
	};
}

/** 两行式：一行主题，若干行指针。组行不带页号与 token 数。 */
export function renderDirectory(
	groups: readonly DirectoryGroup[],
	prompts: DirectoryPrompts,
): string {
	const body = renderGroupLines(groups, prompts);
	return body === "" ? "" : `${prompts.pagesHeader}\n${body}`;
}

/** 只渲染组行，不含 ## Pages；搬运文件与目录正文共用。 */
export function renderGroupLines(
	groups: readonly DirectoryGroup[],
	prompts: DirectoryPrompts,
): string {
	const lines: string[] = [];
	for (const group of groups) {
		lines.push(`- ${group.topic}`);
		for (const pointer of group.pointers) {
			lines.push(
				`  ${prompts.pointer
					.replaceAll("{topic}", pointer.when)
					.replaceAll("{path}", slash(pointer.path))}`,
			);
		}
	}
	return lines.join("\n");
}

/**
 * 本扩展的旧摘要已是目录：只追加新组，不重复 ## Pages。
 * 其他写入者的旧摘要保持原样当前缀，再另起一份目录。
 */
export function inheritSummary(
	previous: { readonly summary: string; readonly ours: boolean } | undefined,
	groups: readonly DirectoryGroup[],
	prompts: DirectoryPrompts,
): string {
	const directory = renderDirectory(groups, prompts);
	if (previous === undefined) return directory;
	if (directory === "" || previous.summary === "") return directory;
	const separator = previous.summary.endsWith("\n") ? "" : "\n";
	if (previous.ours) {
		return `${previous.summary}${separator}${renderGroupLines(groups, prompts)}`;
	}
	return `${previous.summary}${separator}\n${directory}`;
}

export function directoryBudget(
	text: string,
	estimate: (text: string) => number,
	budgetTokens: number,
): { readonly tokens: number; readonly overBudget: boolean } {
	const tokens = estimate(text);
	return { tokens, overBudget: tokens > budgetTokens };
}

function pageRef(token: string): { from: number; to: number } | undefined {
	const matched = PAGE_REF.exec(token.trim());
	if (matched === null) return undefined;
	const from = Number(matched[1]);
	const to = matched[2] === undefined ? from : Number(matched[2]);
	return from <= to ? { from, to } : undefined;
}

function firstLine(text: string): string {
	return (text.split(/\r?\n/, 1)[0] ?? "").trim();
}

function truncate(text: string, max: number): string {
	const points = Array.from(text);
	return points.length <= max ? text : points.slice(0, max).join("");
}

function chars(text: string): number {
	return Array.from(text).length;
}

function slash(path: string): string {
	return path.replaceAll("\\", "/");
}

function pad(number: number): string {
	return String(number).padStart(3, "0");
}
