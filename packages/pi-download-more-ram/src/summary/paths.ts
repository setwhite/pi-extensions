/** 从纯文本里取路径：链接、file:// 与盘符路径允许空格，其余按 token 取；每条候选都有长度界。 */

/** markdown 链接目标：括号里可以带空格与百分号编码。 */
const LINK_TARGET = /\]\(([^)\n]{1,512})\)/g;
/** file:// 路径允许空格，用同一个长度界。 */
const FILE_URL = /file:\/\/[^\n"'<>|]{1,512}/g;
/**
 * 盘符路径允许空格（Windows 常见），长度有界；空格后不得再起锚点，
 * 否则 "C:/a/b then /c/d.md" 会被并成一条。
 */
const DRIVE_PATH =
	/(?<![A-Za-z0-9_.\-/\\])[A-Za-z]:[\\/](?:[^\s"'()<>[\]{}|]| (?![A-Za-z]:[\\/]|[/\\])){1,512}(?=[\s"'()<>[\]{}|]|$)/g;
/** 根斜杠路径不跨空格：整段 token 一次吃完，长度有界。 */
const ROOTED_PATH =
	/(?<![A-Za-z0-9_.\-/\\])\/[^\s"'()<>[\]{}|]{0,512}(?=[\s"'()<>[\]{}|]|$)/g;
/** 裸 token：先按空白与括号切开，再要求带路径分隔符与扩展名。 */
const BARE_TOKEN = /[^\s"'()<>[\]{}|]+/g;

/**
 * 路径结尾：扩展名后面不能再跟文件名字符。`.next/` 里的点是目录名的一部分，
 * `/a/b.md/c.d` 的 `.md` 也是；句末的点、引号、反引号、`#` 都算结尾，
 * 所以 `b.min.js`、`src/a.ts.`、`/x/y.ts#L12` 都取到该取的地方。
 */
const PATH_END = /\.[A-Za-z0-9]{1,8}(?=[^A-Za-z0-9_\-./\\]|\.(?!\w)|$)/;
const PATH_TAIL = /\.[A-Za-z0-9]{1,8}$/;
const TRAILING = /[.,;:]+$/;

const FILE_LIMIT = 10;

function decode(raw: string): string {
	try {
		return decodeURIComponent(raw);
	} catch {
		return raw;
	}
}

/** 归一化：去掉 file://、解码 %20、反斜杠转正斜杠、去掉行尾标点与盘符前多余的斜杠。 */
function normalizePath(raw: string): string {
	const decoded = decode(raw.trim());
	const stripped = decoded.startsWith("file://")
		? decoded.slice("file://".length)
		: decoded;
	return stripped
		.replaceAll("\\", "/")
		.replace(TRAILING, "")
		.replace(/^\/([A-Za-z]:\/)/, "$1");
}

function isPath(value: string): boolean {
	return value.includes("/") && PATH_TAIL.test(value);
}

/** 一条候选切在第一个「扩展名 + 边界」处：点号目录因此整条保留，伪路径也就无从产生。 */
function pathOf(raw: string): string | undefined {
	const end = PATH_END.exec(raw);
	if (end === null) return undefined;
	const path = normalizePath(raw.slice(0, end.index + end[0].length));
	return isPath(path) ? path : undefined;
}

/** 一次性遮住全部命中段：逐条重拼 masked 会退化成 O(匹配数 × 行宽)。 */
function maskSpans(text: string, spans: readonly [number, number][]): string {
	let masked = "";
	let cursor = 0;
	for (const [start, end] of spans) {
		masked += text.slice(cursor, start) + " ".repeat(end - start);
		cursor = end;
	}
	return masked + text.slice(cursor);
}

/**
 * 一行里按五档取路径：链接目标、file://、盘符、根斜杠、剩余裸 token。
 * 前四档先命中再遮住，裸 token 因此不会把一条长路径切成半截。
 */
function pathsOfLine(line: string): string[] {
	// 路径必须带扩展名：没有点的行一次都不试，120KB 的 base64 单行直接返回。
	if (!line.includes(".")) return [];
	const found = new Set<string>();
	// 同一段候选在几档里会重复出现：同一串归一化结果必然相同，算一次就够。
	const seen = new Set<string>();
	let masked = line;
	const collect = (
		pattern: RegExp,
		pick: (match: RegExpMatchArray) => string,
	) => {
		// 前 FILE_LIMIT 条之后的都不进结果：够数就收手，长单行上省掉整段扫描。
		if (found.size >= FILE_LIMIT) return;
		const spans: [number, number][] = [];
		for (const match of masked.matchAll(pattern)) {
			if (found.size >= FILE_LIMIT) break;
			const start = match.index ?? 0;
			spans.push([start, start + match[0].length]);
			const raw = pick(match);
			if (seen.has(raw)) continue;
			seen.add(raw);
			const path = pathOf(raw);
			if (path !== undefined) found.add(path);
		}
		masked = maskSpans(masked, spans);
	};
	collect(LINK_TARGET, (match) => match[1] ?? "");
	collect(FILE_URL, (match) => match[0]);
	collect(DRIVE_PATH, (match) => match[0]);
	collect(ROOTED_PATH, (match) => match[0]);
	collect(BARE_TOKEN, (match) => match[0]);
	return [...found];
}

/** 一条路径可能同时出现在链接、长路径与裸 token 里：归一化后再按路径去重。 */
export function pathsIn(text: string): string[] {
	const found = new Set(text.split("\n").flatMap(pathsOfLine));
	return [...found].slice(0, FILE_LIMIT);
}
