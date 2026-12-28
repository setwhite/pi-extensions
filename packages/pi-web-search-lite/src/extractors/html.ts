/**
 * 本地 HTML 提取：零依赖，把页面转成紧凑的 Markdown 风格正文。
 * 标题、表格行列、列表和代码缩进都是证据的一部分，不能压平：长页目录与 `match` 靠标题定位。
 */

import { type Token, tokenize } from "./tokens.ts";
import type { ExtractedContent, Extractor } from "./types.ts";

/** 这些内容类型不押注在 HTML 提取上，直接抛错顺延。 */
const BINARY_CONTENT_TYPES = [
	/^image\//,
	/^audio\//,
	/^video\//,
	/^application\/(?:pdf|zip|octet-stream|x-7z-compressed)/,
];

export const htmlExtractor: Extractor = {
	id: "html",
	unavailableReason: () => null,
	async extract(url, ctx): Promise<ExtractedContent> {
		const response = await ctx.http.fetchText(url, { signal: ctx.signal });
		const contentType = response.contentType?.toLowerCase() ?? "";
		if (BINARY_CONTENT_TYPES.some((pattern) => pattern.test(contentType))) {
			throw new Error(`unsupported content type: ${contentType || "unknown"}`);
		}
		// Plain text, Markdown and JSON often contain literal tags and indentation.
		if (
			/^(?:text\/(?:plain|markdown|csv)|application\/(?:[\w.-]+\+)?json)\b/.test(
				contentType,
			)
		)
			return { url: response.url, content: response.text };
		return {
			url: response.url,
			title: extractTitle(response.text),
			content: htmlToText(response.text),
		};
	},
};

const NOISE = ["script", "style", "noscript", "title", "svg", "template"];
/** 导航、页脚、侧栏的函数名与版权声明都是噪音。 */
const CHROME = ["nav", "footer", "aside"];

const BLOCKS = new Set(
	"address article blockquote body br caption dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr html li main nav aside ol p pre section summary table tbody td tfoot th thead tr ul".split(
		" ",
	),
);

/** 行内标签不产生空格，否则 `asyncio.<span>run</span>` 会变成 `asyncio. run`，字面量再也匹配不上。 */
const INLINE = new Set(
	"a abbr b bdi bdo cite code data del dfn em font i ins kbd mark q s samp small span strong sub sup time tt u var wbr".split(
		" ",
	),
);

/** `<title>` 文本：先去标签、解实体、压空白；没有时返回 undefined。 */
export function extractTitle(html: string): string | undefined {
	const start = html.search(/<title\b/i);
	if (start < 0) return undefined;
	const rest = html.slice(start);
	const end = rest.search(/<\/title/i);
	if (end < 0) return undefined;
	return inline(tokenize(rest.slice(0, end), new Set())) || undefined;
}

export function htmlToText(html: string): string {
	// 整页正文正好全在导航类标签里时退回未剥版本。
	return (
		render(tokenize(html, new Set([...NOISE, ...CHROME]))) ||
		render(tokenize(html, new Set(NOISE)))
	);
}

/** 片段压成一行。 */
function inline(tokens: readonly Token[]): string {
	return tokens
		.map((token) => {
			if (token.kind === "text") return token.text;
			return INLINE.has(token.name) ? "" : " ";
		})
		.join("")
		.replace(/\s+/g, " ")
		.trim();
}

function render(tokens: readonly Token[]): string {
	const out: string[] = [];
	// 代码块先换成占位符，空白清理碰不到它。
	const code: string[] = [];
	const closeOf = closeFinder(tokens);
	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i];
		if (!token) break;
		if (token.kind === "text") {
			out.push(token.text.replace(/[\uE000\uE001]/g, "").replace(/\s+/g, " "));
			continue;
		}
		const { name } = token;
		if (token.kind === "open") {
			const heading = /^h([1-6])$/.exec(name);
			const end = name === "pre" || heading ? closeOf(name, i) : -1;
			if (end >= 0) {
				const body = tokens.slice(i + 1, end);
				if (heading) {
					// 文档站常在标题末尾放 # 或 ¶ 锚点。
					const title = inline(body).replace(/ ?[#¶]$/, "");
					out.push(title && `\n${"#".repeat(Number(heading[1]))} ${title}`);
				} else {
					const block = codeBlock(body);
					if (block) out.push(`\n\uE000${code.push(block) - 1}\uE001`);
				}
				out.push("\n");
				i = end;
				continue;
			}
			if (name === "table") {
				const table = dataTable(tokens, i);
				if (table) {
					out.push("\n", ...table.lines.map((line) => `${line}\n`));
					i = table.end;
					continue;
				}
			}
			if (name === "li") {
				out.push("\n- ");
				continue;
			}
			// 上标直接贴上去会把 2^10 变成 210；脚注号 [1] 不受影响。
			if (name === "sup" && /^\s*[\w+-]/.test(inline(tokens.slice(i, i + 4))))
				out.push("^");
		}
		out.push(BLOCKS.has(name) ? "\n" : INLINE.has(name) ? "" : " ");
	}
	return (
		out
			.join("")
			.replace(/[^\S\n]+/g, " ")
			.replace(/ ?\n ?/g, "\n")
			.replace(/\n+/g, "\n")
			// 列表项的正文在下一行时接回来；空项去掉。围栏必须独占一行。
			.replace(/^-\n(?!-|\uE000)/gm, "- ")
			.replace(/^-(?:\n|$)/gm, "")
			.replace(
				/\uE000(\d+)\uE001/g,
				(_match, i: string) => code[Number(i)] ?? "",
			)
			.trim()
	);
}

/** 找下一个同名闭合标签。已知后面没有时不再重扫。 */
function closeFinder(tokens: readonly Token[]) {
	const missing = new Set<string>();
	return (name: string, from: number): number => {
		if (missing.has(name)) return -1;
		for (let i = from + 1; i < tokens.length; i++) {
			const token = tokens[i];
			if (token?.kind === "close" && token.name === name) return i;
		}
		missing.add(name);
		return -1;
	};
}

function codeBlock(tokens: readonly Token[]): string {
	// 有些高亮器每行一个 div，源码里没有换行。
	const lined = tokens.some(
		(token) =>
			(token.kind === "text" && token.text.includes("\n")) ||
			(token.kind !== "text" && token.name === "br"),
	);
	const text = tokens
		.map((token) => {
			if (token.kind === "text") return token.text;
			if (token.name === "br") return token.kind === "open" ? "\n" : "";
			return !lined && token.kind === "close" && BLOCKS.has(token.name)
				? "\n"
				: "";
		})
		.join("")
		.replace(/\r\n?/g, "\n")
		.replace(/\u00A0/g, " ")
		.split("\n")
		.map((line) => line.trimEnd())
		.join("\n")
		.replace(/^\n+/, "")
		.trimEnd();
	if (text === "") return "";
	const runs = text.match(/^ {0,3}`{3,}/gm) ?? [];
	const longest = runs.reduce((n, run) => Math.max(n, run.trim().length), 2);
	const fence = "`".repeat(longest + 1);
	return `${fence}\n${text}\n${fence}`;
}

const MAX_CELL_CHARS = 1_000;
const MAX_COLUMNS = 100;

type Cell = { attrs: string; tokens: Token[] };

/**
 * 数据表按行输出，单元格用 | 分隔并保留空格子，列才对得上。
 * 跨行单元格在每行重复。嵌套表的外层，以及含标题、代码或大段正文的是排版表，返回 undefined 按普通块处理。
 */
function dataTable(tokens: readonly Token[], start: number) {
	const caption: Token[] = [];
	const rows: Cell[][] = [];
	let cell: Token[] | undefined;
	let end = start + 1;
	for (; ; end++) {
		const token = tokens[end];
		if (!token) return undefined;
		if (token.kind === "text") {
			(cell ?? (rows.length ? undefined : caption))?.push(token);
			continue;
		}
		const { kind, name } = token;
		if (name === "table") {
			if (kind === "close") break;
			return undefined;
		}
		if (/^(?:pre|h[1-6])$/.test(name)) return undefined;
		if (name === "tr") {
			cell = undefined;
			if (kind === "open") rows.push([]);
		} else if (name === "td" || name === "th") {
			cell = undefined;
			if (kind === "close") continue;
			cell = [];
			if (!rows.length) rows.push([]);
			rows.at(-1)?.push({ attrs: token.attrs, tokens: cell });
		} else (cell ?? (rows.length ? undefined : caption))?.push(token);
	}
	const lines = tableLines(rows);
	return lines && { end, lines: [inline(caption), ...lines] };
}

function tableLines(rows: readonly Cell[][]): string[] | undefined {
	const spans: ({ text: string; left: number } | undefined)[] = [];
	const lines: string[] = [];
	for (const row of rows) {
		const line: string[] = [];
		const carry = () => {
			for (let above = spans[line.length]; above; above = spans[line.length]) {
				above.left--;
				if (above.left === 0) spans[line.length] = undefined;
				line.push(above.text);
			}
		};
		for (const { attrs, tokens } of row) {
			const text = inline(tokens);
			if (text.length > MAX_CELL_CHARS) return undefined;
			carry();
			const down = span(attrs, "rowspan");
			const across = span(attrs, "colspan");
			if (line.length + across > MAX_COLUMNS) return undefined;
			for (let i = 0; i < across; i++) {
				const value = i === 0 ? text : "";
				if (down > 1) spans[line.length] = { text: value, left: down - 1 };
				line.push(value);
			}
		}
		carry();
		if (line.some((value) => value !== "")) lines.push(line.join(" | "));
	}
	return lines;
}

function span(attrs: string, name: "rowspan" | "colspan"): number {
	const value = new RegExp(`\\b${name}\\s*=\\s*["']?(\\d+)`, "i").exec(
		attrs,
	)?.[1];
	return Math.max(1, Number(value ?? 1));
}
