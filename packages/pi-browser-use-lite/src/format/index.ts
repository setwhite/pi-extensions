/**
 * 结构化结果转模型可见文本的纯函数：不读文件、不读配置、不看时间。
 * 类型在本地定义，谁也不依赖，免得往叶子模块带进协议类型。
 */

/** 一次操作的变更量：元素三元组（标签、角色、可见文本）的计数。 */
export interface Changed {
	added: number;
	removed: number;
	updated: number;
}

/** 一条标签页信息的可见字段。`group` 是组名，不在组里时不带。 */
export interface TabInfo {
	id: number;
	active?: boolean;
	title?: string;
	url?: string;
}

/** 一条错误的固定两行：`<class>: <原因>` 与 `hint: <下一步>`。没有下一步时只留第一行。 */
export function errorText(error: {
	class: string;
	message: string;
	hint: string;
	execution?: string;
}): string {
	const status =
		error.execution === "not_executed" ? " (command not executed)" : "";
	const first = `${error.class}: ${error.message}${status}`;
	return error.hint === "" ? first : `${first}\nhint: ${error.hint}`;
}

/** 变更行：`+增 -删 ~改`。 */
export function changedLine(changed: Changed): string {
	return `changed: +${changed.added} -${changed.removed} ~${changed.updated}`;
}

/**
 * 动作顺带开的新标签。目标标签自己的 URL 不变，模型只能靠这一行知道页面开了新页，
 * 否则会把「URL 没变」读成「动作没生效」再按一遍。
 */
export function openedLine(opened: readonly TabInfo[]): string {
	const [first] = opened;
	if (opened.length === 1 && first !== undefined)
		return `opened: +1 ${tabLine(first)} ${nextTabHint(String(first.id))}`;
	return [
		`opened: +${opened.length} ${nextTabHint("<id>")}`,
		...opened.map((tab) => `  ${tabLine(tab)}`),
	].join("\n");
}

/**
 * 新标签的 id 已经在这一行里，提醒下一轮直接拿它当 `tab`：
 * 否则模型会为了拿 id 再调一次 `chrome_tab list`，多一轮往返。
 */
function nextTabHint(id: string): string {
	return `(next: tab=${id})`;
}

/** 剪枝后的文本与是否剪过。 */
export interface Cut {
	text: string;
	truncated: boolean;
}

interface JsonStringField {
	parent: Record<string, unknown>;
	key: string;
	original: string;
	current: string;
	encoded: number;
}

/** 预算只约束模型看到的 JSON，不改变 details 里的原值。 */
export function fitJson(value: unknown, limit: number): Cut {
	const target = value ?? null;
	const compact = JSON.stringify(target) ?? "null";
	if (compact.length <= limit) return { text: compact, truncated: false };

	const root: Record<string, unknown> = { value: JSON.parse(compact) };
	const strings: JsonStringField[] = [];
	const arrays: unknown[][] = [];
	collectJsonFields(root, "value", strings, arrays);

	let length = compact.length;
	let shortened = false;
	const shortenPass = (minLength: number): void => {
		while (length > limit) {
			let longest = 0;
			for (const field of strings) {
				if (field.current.length > longest) longest = field.current.length;
			}
			if (longest <= minLength) break;
			const next = Math.max(
				minLength,
				Math.ceil(longest / 2),
				longest - (length - limit),
			);
			let changed = false;
			for (const field of strings) {
				if (field.current.length <= next) continue;
				const replacement = shortenJsonString(field.original, next);
				if (replacement.length >= field.current.length) continue;
				const encoded = JSON.stringify(replacement).length;
				field.parent[field.key] = replacement;
				length += encoded - field.encoded;
				field.current = replacement;
				field.encoded = encoded;
				changed = true;
				shortened = true;
				// 只更新本来就有的 Truncated 标记，不为普通字段新增标记。
				const flag = `${field.key}Truncated`;
				if (Object.hasOwn(field.parent, flag) && field.parent[flag] !== true) {
					const oldFlag = JSON.stringify(field.parent[flag]).length;
					field.parent[flag] = true;
					length += JSON.stringify(true).length - oldFlag;
				}
			}
			if (!changed) break;
		}
	};

	// 有数组时先只缩超过 32 字符的长串；短字段留给后面的丢旧数组项保住。
	shortenPass(arrays.length > 0 ? 32 : 1);
	let text = JSON.stringify(root.value);
	if (text.length <= limit) return { text, truncated: shortened };

	if (
		root.value !== null &&
		typeof root.value === "object" &&
		!Array.isArray(root.value)
	) {
		Object.assign(root.value, { _truncated: true });
		text = JSON.stringify(root.value);
		if (text.length <= limit) return { text, truncated: true };
	}
	for (const items of arrays) {
		if (text.length <= limit) break;
		let excess = text.length - limit;
		let start = 0;
		// 先保留每列最新一项；还不够再缩最后一项里的字符串。
		while (excess > 0 && start < items.length - 1) {
			excess -=
				JSON.stringify(items[start]).length +
				(start + 1 < items.length ? 1 : 0);
			start++;
		}
		if (start === 0) continue;
		items.splice(0, start);
		text = JSON.stringify(root.value);
		if (text.length <= limit) return { text, truncated: true };
	}

	strings.length = 0;
	collectJsonFields(root, "value", strings, []);
	length = text.length;
	shortenPass(1);
	text = JSON.stringify(root.value);
	if (text.length <= limit) return { text, truncated: true };

	for (const items of arrays) {
		if (text.length <= limit) break;
		if (items.length === 0) continue;
		items.length = 0;
		text = JSON.stringify(root.value);
		if (text.length <= limit) return { text, truncated: true };
	}
	const marker = JSON.stringify({ _truncated: true });
	return { text: marker.length <= limit ? marker : "0", truncated: true };
}

function collectJsonFields(
	parent: Record<string, unknown>,
	key: string,
	strings: JsonStringField[],
	arrays: unknown[][],
): void {
	const child = parent[key];
	if (typeof child === "string") {
		strings.push({
			parent,
			key,
			original: child,
			current: child,
			encoded: JSON.stringify(child).length,
		});
	}
	if (typeof child !== "object" || child === null) return;
	if (Array.isArray(child)) arrays.push(child);
	for (const name of Object.keys(child))
		collectJsonFields(child as Record<string, unknown>, name, strings, arrays);
}

/**
 * 缩到 maxLength 字符以内。本身是 JSON 对象或数组的字符串（如 eval 返回的
 * JSON.stringify 结果）按结构剪并编码回字符串，第二次 JSON.parse 仍合法。
 */
function shortenJsonString(raw: string, maxLength: number): string {
	const parsed = jsonContainerOf(raw);
	if (parsed !== undefined) return fitJson(parsed, maxLength).text;
	return `${raw.slice(0, maxLength - 1)}…`;
}

function jsonContainerOf(raw: string): object | undefined {
	let start = 0;
	let end = raw.length;
	while (start < end && raw.charCodeAt(start) <= 32) start++;
	while (end > start && raw.charCodeAt(end - 1) <= 32) end--;
	if (end - start < 2) return undefined;
	const first = raw[start];
	const last = raw[end - 1];
	if (!((first === "{" && last === "}") || (first === "[" && last === "]")))
		return undefined;
	try {
		const parsed: unknown = JSON.parse(raw.slice(start, end));
		return typeof parsed === "object" && parsed !== null ? parsed : undefined;
	} catch {
		return undefined;
	}
}

/** 值转文本：字符串原样给，其余按 JSON。`undefined` 按 `null`，与 JSON 一致。 */
export function valueText(value: unknown): string {
	if (typeof value === "string") return value;
	return JSON.stringify(value) ?? "null";
}

/** 标签页清单：首行标 target，之后每行 `<id> [target] [active] <标题> <url>`。 */
export function tabsText(tabs: readonly TabInfo[], targetId?: number): string {
	const lines = [`target: ${targetId === undefined ? "none" : targetId}`];
	// 空列表不能回空字符串：模型会把「没有标签」读成「工具没输出」。
	if (tabs.length === 0) {
		lines.push("no tabs in this session yet");
		return lines.join("\n");
	}
	lines.push(
		...tabs.map((tab) => tabLine(tab, { target: tab.id === targetId })),
	);
	return lines.join("\n");
}

/** 候选列表：最多 `limit` 行，被截断时首行注明总数。 */
export function candidatesText(tabs: readonly TabInfo[], limit = 5): string {
	const shown = tabs.slice(0, limit).map((tab) => tabLine(tab));
	if (tabs.length <= limit) return shown.join("\n");
	return [
		`showing ${limit} of ${tabs.length} candidates:`,
		...shown.map((line) => `  ${line}`),
	].join("\n");
}

/** 一条页面快照里执行器用到的字段。扩展侧的形状见 background/page/snapshot.js。 */
export interface Snapshot {
	tabId?: number;
	mode: string;
	url?: string;
	title?: string;
	summary?: string;
	headings?: { level: number; text: string }[];
	elements?: SnapshotElement[];
	hints?: string[];
	changes?: Changed & { lines?: string[]; note?: string; text?: string };
	text?: string;
	truncated?: boolean;
	nextOffset?: number;
	element?: Record<string, unknown>;
}

/** 一条元素行用到的字段。渲染与预算都只看这几个字段。 */
export interface SnapshotElement {
	ref: string;
	tag?: string;
	role?: string;
	name?: string;
	text?: string;
	href?: string;
	context?: string;
	/** 过滤词命中控件所在行时，该行的文字。 */
	row?: string;
	/** 位于页眉、导航、侧栏或页脚。 */
	nav?: boolean;
	type?: string;
	frame?: string;
	checked?: boolean;
	disabled?: boolean;
	selected?: boolean;
	expanded?: boolean;
	filled?: boolean;
	rect?: { x: number; y: number; width: number; height: number };
}

/** 候选元素列表：最多 `limit` 行，被截断时首行注明总数。 */
export function elementCandidatesText(
	elements: readonly SnapshotElement[],
	limit = 5,
): string {
	const shown = elements.slice(0, limit).map(elementLine);
	if (elements.length <= limit) return shown.join("\n");
	return [
		`showing ${limit} of ${elements.length} candidates:`,
		...shown.map((line) => `  ${line}`),
	].join("\n");
}

/** 元素块的表头。预算按渲染后的整块算，所以表头与换行也要计入。 */
const ELEMENTS_TITLE_CHARS = "elements:".length + 1;

/**
 * 把元素清单裁到 `budget` 字符内，按渲染后的行长度算。
 * 至少留一条：一条都留不下时模型看不到任何元素，比超预算更糟。
 */
export function limitElements(
	elements: readonly SnapshotElement[],
	budget: number,
): { elements: SnapshotElement[]; omitted: number } {
	const kept: SnapshotElement[] = [];
	let used = ELEMENTS_TITLE_CHARS;
	for (const element of elements) {
		const cost = elementLine(element).length + 3; // 两格缩进 + 换行
		if (kept.length > 0 && used + cost > budget) break;
		kept.push(element);
		used += cost;
	}
	return { elements: kept, omitted: elements.length - kept.length };
}

/** 快照的正文：页面身份、摘要、标题树、元素状态、hints、变更，最后是正文或深查结果。 */
export function snapshotText(snapshot: Snapshot, queryOnly = false): string {
	const lines: string[] = [];
	if (snapshot.tabId !== undefined) lines.push(`tab: ${snapshot.tabId}`);
	if (!queryOnly && snapshot.mode !== "changes") {
		if (snapshot.url !== undefined && snapshot.url !== "")
			lines.push(`url: ${shortUrl(snapshot.url)}`);
		if (snapshot.title !== undefined && snapshot.title !== "")
			lines.push(`title: ${shortTitle(snapshot.title)}`);
	}
	if (snapshot.summary !== undefined && snapshot.summary !== "")
		lines.push(`summary: ${snapshot.summary}`);
	pushBlock(lines, "headings", snapshot.headings?.map(headingLine));
	pushBlock(lines, "elements", snapshot.elements?.map(elementLine));
	for (const hint of snapshot.hints ?? [])
		if (hint !== "") lines.push(`hint: ${hint}`);
	const changes = snapshot.changes;
	if (changes !== undefined) {
		lines.push(changedLine(changes));
		for (const line of changes.lines ?? [])
			if (line !== "") lines.push(`  ${line}`);
		if (changes.note !== undefined && changes.note !== "")
			lines.push(`note: ${changes.note}`);
	}
	if (snapshot.text !== undefined && snapshot.text !== "")
		lines.push(snapshot.text);
	if (snapshot.element !== undefined)
		lines.push(`element: ${JSON.stringify(snapshot.element)}`);
	if (snapshot.nextOffset !== undefined)
		lines.push(`[next offset=${snapshot.nextOffset}]`);
	else if (snapshot.truncated === true) lines.push("[truncated]");
	return lines.join("\n");
}

/** 落盘的截图：每个文件一行。 */
export function savedText(paths: readonly string[]): string {
	return paths.map((path) => `Saved ${path}`).join("\n");
}

/** 日志清单压成行：控制台一条一行，网络每条一行摘要，整体按字符预算保留较新的记录。 */
export function logsText(
	logs: "console" | "network",
	records: readonly unknown[],
	note: string | undefined,
	limit: number,
): string {
	const lines = records.map((record) =>
		logs === "console" ? consoleLine(record) : networkLine(record),
	);
	if (lines.length === 0) lines.push("no records");
	if (note !== undefined && note !== "") lines.push(`note: ${note}`);
	return fitLines(lines, limit);
}

function consoleLine(record: unknown): string {
	if (typeof record !== "object" || record === null) return valueText(record);
	const { level, text } = record as { level?: unknown; text?: unknown };
	if (typeof text !== "string") return valueText(record);
	const label = typeof level === "string" && level !== "" ? level : "log";
	return `${label} ${text.replace(/\r?\n/g, "\\n")}`;
}

function networkLine(record: unknown): string {
	if (typeof record !== "object" || record === null) return valueText(record);
	const entry = record as Record<string, unknown>;
	if (typeof entry.id !== "string" || typeof entry.url !== "string")
		return valueText(record);
	const state =
		entry.failed === true ? "failed" : entry.pending === true ? "pending" : "";
	const status = typeof entry.status === "number" ? String(entry.status) : "";
	const parts = [
		entry.id,
		status || state || "-",
		typeof entry.method === "string" ? entry.method : "?",
		shortUrl(entry.url),
	];
	if (typeof entry.durationMs === "number") parts.push(`${entry.durationMs}ms`);
	if (entry.redirected === true) parts.push("redirected");
	if (status && state) parts.push(state);
	return parts.join(" ");
}

function fitLines(lines: string[], limit: number): string {
	const full = lines.join("\n");
	if (full.length <= limit) return full;
	const kept: string[] = [];
	let used = 0;
	for (let index = lines.length - 1; index >= 0; index--) {
		const line = lines[index];
		if (line === undefined) continue;
		const cost = line.length + 1;
		if (used + cost > limit - 64) break;
		kept.unshift(line);
		used += cost;
	}
	let dropped = lines.length - kept.length;
	for (;;) {
		const marker = `[truncated: ${dropped} earlier records omitted]`;
		const text = kept.length === 0 ? marker : `${marker}\n${kept.join("\n")}`;
		if (text.length <= limit) return text;
		if (kept.length === 0) return marker.slice(0, limit);
		const removed = kept.shift();
		if (removed === undefined) return marker.slice(0, limit);
		dropped += 1;
	}
}

function pushBlock(
	lines: string[],
	title: string,
	body: readonly string[] | undefined,
): void {
	if (body === undefined || body.length === 0) return;
	lines.push(`${title}:`);
	for (const line of body) lines.push(`  ${line}`);
}

function headingLine(heading: { level: number; text: string }): string {
	return `h${heading.level} ${heading.text}`;
}

function elementLine(element: SnapshotElement): string {
	const role =
		element.type === "password" || element.type === "file"
			? element.type
			: element.role;
	const parts = [element.ref, role || element.tag || ""];
	if (element.name !== undefined && element.name !== "") {
		parts.push(quote(element.name));
	}
	if (
		element.text !== undefined &&
		element.text !== "" &&
		element.text !== element.name
	) {
		parts.push(quote(element.text));
	}
	for (const state of elementStates(element)) parts.push(state);
	if (element.href !== undefined && element.href !== "")
		parts.push(`href=${quote(element.href)}`);
	if (element.frame !== undefined && element.frame !== "")
		parts.push(`frame=${quote(element.frame)}`);
	return parts.filter((part) => part !== "").join(" ");
}

function elementStates(element: SnapshotElement): string[] {
	const states: string[] = [];
	if (element.checked === true) states.push("checked");
	if (element.disabled === true) states.push("disabled");
	if (element.selected === true) states.push("selected");
	if (element.expanded === true) states.push("expanded");
	if (element.filled === true) states.push("filled");
	return states;
}

function quote(text: string): string {
	return `"${text}"`;
}

export function shortTitle(title: string): string {
	return shorten(title, 96);
}

export function shortUrl(url: string): string {
	return shorten(url, 180);
}

function shorten(value: string, limit: number): string {
	const line = value.replace(/\s+/g, " ").trim();
	return line.length <= limit ? line : `${line.slice(0, limit - 1)}…`;
}

export function tabLine(
	tab: TabInfo,
	options: { target?: boolean } = {},
): string {
	const parts = [String(tab.id)];
	if (options.target === true) parts.push("target");
	if (tab.active === true) parts.push("active");
	parts.push(shortTitle(tab.title ?? ""), shortUrl(tab.url ?? ""));
	return parts.filter((part) => part !== "").join(" ");
}
