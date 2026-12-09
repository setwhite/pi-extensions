import { renderTurn } from "./file.ts";
import { CJK } from "./text.ts";
import type { PageLimits, PagePlan, PageTurn } from "./types.ts";

const TASK_CHARS = 60;
const UTF8 = new TextEncoder();

/** 估算口径：CJK 一字约 1 token，其余约 4 字符 1 token。 */
export function estimateTokens(text: string): number {
	const cjk = text.match(CJK)?.length ?? 0;
	return cjk + Math.ceil((text.length - cjk) / 4);
}

/**
 * 从冷区第一轮正向累加 pi turn：加入当前轮后达到 token 或字节上限就封页。
 * 边界只落在整轮之后；单轮自身超限时独立成页。没有 user 的页继承上一页任务。
 */
export function planPages(
	turns: readonly PageTurn[],
	limits: PageLimits,
): PagePlan[] {
	const firstPage = limits.firstPage ?? 1;
	const pages: PagePlan[] = [];
	let current: PageTurn[] = [];
	let tokens = 0;
	let bytes = 0;
	let task: string | undefined;
	let previousTask = "";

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
		task = undefined;
	};

	for (const turn of turns) {
		if (turn.entries.length === 0) continue;
		const body = renderTurn(turn);
		const turnTokens = estimateTokens(body);
		const turnBytes = UTF8.encode(body).byteLength;
		// 自身越限的 turn 必须独占一页：先封掉前面未达阈值的页，再把它单独加进来。
		if (
			current.length > 0 &&
			(turnTokens >= limits.minTokens || turnBytes >= limits.maxBytes)
		) {
			seal();
		}
		current.push(turn);
		tokens += turnTokens;
		bytes += turnBytes;
		const latestUser = latestUserLine(turn);
		if (latestUser !== undefined) task = latestUser;
		if (tokens >= limits.minTokens || bytes >= limits.maxBytes) seal();
	}
	seal();
	return pages;
}

function latestUserLine(turn: PageTurn): string | undefined {
	let latest: string | undefined;
	for (const entry of turn.entries) {
		if (entry.role === "user") latest = truncate(firstLine(entry.content));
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
