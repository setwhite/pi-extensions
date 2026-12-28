/** HTML 单遍扫描。页面不可信：每个字符只看常数次，未闭合的标签和引号不能拖慢或吞掉正文。 */

import { decodeEntities } from "./entities.ts";

export type Token =
	| { kind: "text"; text: string }
	| { kind: "open" | "close"; name: string; attrs: string };

/** 解析为标签与已解码的文本。`skip` 中的元素连同内容丢弃；没有闭合标签时只忽略标签本身。 */
export function tokenize(html: string, skip: ReadonlySet<string>): Token[] {
	const tokens: Token[] = [];
	// 只转 ASCII，保持下标与原文一致。
	const lower = html.replace(/[A-Z]+/g, (run) => run.toLowerCase());
	const tagEnd = tagEndFinder(html);
	const text = (from: number, to: number) => {
		if (to > from)
			tokens.push({ kind: "text", text: decodeEntities(html.slice(from, to)) });
	};
	const name = /[a-z][a-z0-9:-]*/y;
	let at = 0;
	let from = 0;
	while (at < html.length) {
		const open = html.indexOf("<", at);
		if (open < 0) break;
		if (html.startsWith("<!--", open)) {
			text(from, open);
			const end = html.indexOf("-->", open + 4);
			at = from = end < 0 ? html.length : end + 3;
			continue;
		}
		const closing = html[open + 1] === "/";
		const start = open + (closing ? 2 : 1);
		name.lastIndex = start;
		const tag = name.exec(lower)?.[0];
		if (tag === undefined && !/[!?]/.test(html.charAt(start))) {
			// 正文里的小于号。
			at = open + 1;
			continue;
		}
		text(from, open);
		const end = tagEnd(start);
		at = from = end;
		if (tag === undefined) continue;
		if (!closing && skip.has(tag)) {
			const close = lower.indexOf(`</${tag}`, end);
			if (close >= 0) at = from = tagEnd(close + 2);
			else skip = new Set([...skip].filter((item) => item !== tag));
			continue;
		}
		tokens.push({
			kind: closing ? "close" : "open",
			name: tag,
			attrs: html.slice(start + tag.length, end),
		});
	}
	text(from, html.length);
	return tokens;
}

/** 返回标签结束后的下标。属性值里的 > 不算结束；引号不配对时退回最近的 >。 */
function tagEndFinder(html: string): (from: number) => number {
	let paired = true;
	return (from) => {
		if (paired) {
			const stop = /[>"']/g;
			stop.lastIndex = from;
			for (let hit = stop.exec(html); hit; hit = stop.exec(html)) {
				if (hit[0] === ">") return stop.lastIndex;
				const quote = html.indexOf(hit[0], stop.lastIndex);
				if (quote < 0) break;
				stop.lastIndex = quote + 1;
			}
			// 扫到了末尾：之后不再信任引号，否则每个标签都要重扫一遍。
			paired = false;
		}
		const end = html.indexOf(">", from);
		return end < 0 ? html.length : end + 1;
	};
}
