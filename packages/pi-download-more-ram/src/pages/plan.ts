import { pageHeader, renderTurn } from "./file.ts";
import { CJK } from "./text.ts";
import type {
	PageEntry,
	PageLimits,
	PagePlan,
	PagePrompts,
	PageTurn,
} from "./types.ts";

const TASK_CHARS = 60;
const MAX_READ_BYTES = 48 * 1024;
const MAX_READ_LINES = 1_900;

/** 估算口径：CJK 一字约 1 token，其余约 4 字符 1 token。 */
export function estimateTokens(text: string): number {
	const cjk = text.match(CJK)?.length ?? 0;
	return cjk + Math.ceil((text.length - cjk) / 4);
}

/** 传入冷页模板时按最终文件计量。只有一整轮装不下时才拆分物理卷。 */
export function planPages(
	turns: readonly PageTurn[],
	limits: PageLimits,
	prompt?: PagePrompts,
	previousTask = "",
): PagePlan[] {
	const firstPage = limits.firstPage ?? 1;
	const pages: PagePlan[] = [];
	let current: PageTurn[] = [];
	let tokens = 0;
	let bytes = 0;
	let task: string | undefined;
	let breaks = 0;
	const maxTokens = limits.maxTokens ?? Number.MAX_SAFE_INTEGER;
	const maxBytes = Math.min(MAX_READ_BYTES, limits.maxBytes);
	const maxLines = Math.min(MAX_READ_LINES, limits.maxLines ?? MAX_READ_LINES);
	const byUserTurn = limits.splitByUserTurn === true;
	const sealTokens = byUserTurn ? maxTokens : limits.minTokens;
	const room = (label: string) => {
		const header = prompt
			? pageHeader(firstPage + pages.length, label, prompt)
			: "";
		return {
			bytes: maxBytes - Buffer.byteLength(header) - 1,
			breaks: maxLines - lineBreaks(header) - 2,
		};
	};

	const seal = (): void => {
		if (current.length === 0) return;
		const first = current[0]?.entries[0];
		const last = current.at(-1)?.entries.at(-1);
		if (first === undefined || last === undefined) return;
		const sealedTask = task ?? previousTask;
		previousTask = sealedTask;
		pages.push({
			number: firstPage + pages.length,
			from: first.index,
			to: last.index,
			task: sealedTask,
			turns: current,
			tokens,
			bytes,
		});
		current = [];
		tokens = 0;
		bytes = 0;
		breaks = 0;
		task = undefined;
	};

	function append(turn: PageTurn): void {
		if (!turn.entries.length) return;
		const body = renderTurn(turn);
		const turnTokens = estimateTokens(body);
		const size = Buffer.byteLength(body);
		const lines = lineBreaks(body);
		const nextTask = latestUserLine(turn) ?? task ?? previousTask;
		const startsUser = turn.entries[0]?.role === "user";
		if (byUserTurn) {
			if (current.length && startsUser && tokens >= limits.minTokens) seal();
			if (
				current.length &&
				(tokens + turnTokens > maxTokens || bytes + size + 2 > limits.maxBytes)
			)
				seal();
		} else if (
			current.length &&
			(turnTokens >= limits.minTokens || size >= limits.maxBytes)
		) {
			seal();
		}
		if (prompt) {
			let free = room(nextTask);
			if (
				current.length &&
				(bytes + size + 2 > free.bytes || breaks + lines + 2 > free.breaks)
			) {
				seal();
				free = room(nextTask);
			}
			if (size > free.bytes || lines > free.breaks) {
				if (turn.entries.length > 1) {
					for (const entry of turn.entries) append({ entries: [entry] });
				} else {
					const entry = turn.entries[0];
					if (entry) split(entry, nextTask);
				}
				return;
			}
		}
		const separator = current.length ? 2 : 0;
		current.push(turn);
		tokens += turnTokens;
		bytes += size + separator;
		breaks += lines + separator;
		task = nextTask;
		if (tokens >= sealTokens || bytes >= limits.maxBytes) seal();
	}

	function split(entry: PageEntry, label: string): void {
		let start = 0;
		let part = entry.part ?? 1;
		// 工具命令是标题提示，调用原文已在 assistant 条目中；续卷不重复长命令。
		while (start < entry.content.length) {
			const fragment = {
				...entry,
				part,
				content: "",
				tool:
					part === 1 &&
					entry.tool &&
					Buffer.byteLength(entry.tool) < maxBytes / 4
						? firstLine(entry.tool)
						: undefined,
			};
			const free = room(label);
			const heading = renderTurn({ entries: [fragment] });
			const end = fragmentEnd(
				entry.content,
				start,
				free.bytes - Buffer.byteLength(heading) - 1,
				free.breaks - lineBreaks(heading) - 1,
			);
			if (end === start)
				throw new Error("archive page limit too small for header and content");
			fragment.content = entry.content.slice(start, end);
			const turn = { entries: [fragment] };
			const body = renderTurn(turn);
			task = label;
			current = [turn];
			bytes = Buffer.byteLength(body);
			breaks = lineBreaks(body);
			tokens = estimateTokens(body);
			start = end;
			part++;
			if (start < entry.content.length || tokens >= sealTokens) seal();
		}
		if (!entry.content)
			throw new Error("archive page limit too small for entry header");
	}

	for (const turn of turns) append(turn);
	seal();
	return pages;
}

function lineBreaks(text: string): number {
	return text.split("\n").length - 1;
}

function fragmentEnd(
	text: string,
	start: number,
	bytes: number,
	breaks: number,
): number {
	let end = start;
	while (end < text.length && breaks >= 0) {
		const point = text.codePointAt(end);
		if (point === undefined) break;
		bytes -= point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
		if (bytes < 0 || (point === 10 && --breaks < 0)) break;
		end += point > 0xffff ? 2 : 1;
	}
	return end;
}

function latestUserLine(turn: PageTurn): string | undefined {
	let latest: string | undefined;
	for (const entry of turn.entries) {
		if (entry.role === "user" && (entry.part ?? 1) === 1)
			latest = truncate(firstLine(entry.content));
	}
	return latest;
}

function firstLine(text: string): string {
	return (text.split(/\r?\n/, 1)[0] ?? "").trim();
}

function truncate(text: string): string {
	const chars = Array.from(text);
	return chars.length <= TASK_CHARS
		? text
		: chars.slice(0, TASK_CHARS).join("");
}
