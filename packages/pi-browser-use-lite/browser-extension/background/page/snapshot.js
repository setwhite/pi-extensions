import {
	executeScriptWithFallback,
	injectScriptFile,
} from "../input/debugger.js";

/** 3 个模式。 */
const MODES = new Set(["refs", "text", "changes"]);
/** 注入目录里的采集脚本。 */
const SNAPSHOT_FILE = "page/snapshot.js";
/** `refs` 的摘要上限。 */
const SUMMARY_LIMIT = 500;
/** 正文硬上限，配置的 textChars 再大也不超过它。 */
const FULL_LIMIT = 30_000;
/** `changes` 的字符与条目上限。 */
const CHANGES_CHARS = 600;
const CHANGES_MAX = 20;
/** 参与变更比较的状态位；值不参与，也不输出。 */
const STATE_KEYS = ["checked", "disabled", "selected", "expanded", "filled"];
/** 基线在 storage.session 里的键前缀，后面接标签 id。 */
const BASELINE_PREFIX = "snapshot.baseline.";

// 标签关掉后基线不会再被读到，留着只占 storage.session 的配额。
globalThis.chrome?.tabs?.onRemoved?.addListener((tabId) => {
	void chrome.storage.session.remove(`${BASELINE_PREFIX}${tabId}`);
});

/**
 * 取一次页面快照。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @param {"refs" | "text" | "changes"} [params.mode] 模式，默认 `refs`
 * @param {string} [params.query] 自然语言查找，命中越多的元素排越前
 * @param {string} [params.ref] 深查的元素 ref
 * @param {string} [params.selector] 深查的 CSS 选择器，同时给 ref 时以 ref 为准
 * @param {number} params.maxElements 元素上限
 * @param {number} params.textChars `text` 模式的正文上限
 * @returns {Promise<object>} 按模式裁剪过的快照
 */
export async function snapshotPage({
	tabId,
	mode = "refs",
	query,
	offset,
	limit,
	ref,
	selector,
	maxElements,
	textChars,
} = {}) {
	requireOptionalString(ref, "ref");
	requireOptionalString(selector, "selector");
	if (ref || selector) {
		if (!MODES.has(mode)) throw new Error(`bad_args: unknown mode: ${mode}`);
		requirePositive(maxElements, "maxElements");
		requirePositive(textChars, "textChars");
		requireOptionalString(query, "query");
		const target = await runPage(tabId, "inspect", { ref, selector });
		return {
			mode,
			url: target.url,
			title: target.title,
			element: target.element,
		};
	}
	const payload = await collectPage(tabId, { mode, query });
	return await snapshotFromPayload(tabId, payload, {
		mode,
		query,
		offset,
		limit,
		maxElements,
		textChars,
	});
}

/**
 * 用已经采到的 payload 生成快照并推进读取基线。动作后的快照复用它，少采一次。
 * @param {number} tabId 标签 id
 * @param {object} payload 页面采集结果
 * @param {{ mode?: string, query?: string, maxElements: number, textChars: number }} options 模式与上限
 * @returns {Promise<object>} 按模式裁剪过的快照
 */
export async function snapshotFromPayload(
	tabId,
	payload,
	{ mode = "refs", query, offset = 0, limit, maxElements, textChars } = {},
) {
	if (!MODES.has(mode)) throw new Error(`bad_args: unknown mode: ${mode}`);
	requirePositive(maxElements, "maxElements");
	requirePositive(textChars, "textChars");
	requireOptionalString(query, "query");
	const changes = await takeChanges(tabId, payload);
	return format(payload, {
		mode,
		query,
		offset,
		limit,
		maxElements,
		textChars,
		changes,
	});
}

/**
 * 采一次完整 payload。供请求复用与外部调用。
 * @param {number} tabId 标签 id
 * @returns {Promise<object>} 页面采集结果
 */
export async function collectPage(tabId, { mode = "refs", query } = {}) {
	const needle = query?.trim();
	const light = mode === "changes" || (mode === "refs" && !!needle);
	return await runPage(tabId, "collect", {
		...(light && { light }),
		...(light && mode === "refs" && { observe: true }),
		...(mode === "refs" && needle && { text: true, lines: true }),
		...(mode === "text" && {
			observe: false,
			lines: !!needle,
			main: !needle,
		}),
	});
}

/**
 * 深查一个元素。指针类动作先用它把 `ref` 换成坐标。
 * @param {number} tabId 标签 id
 * @param {object} target 定位，二选一
 * @param {string} [target.ref] 元素 ref
 * @param {string} [target.selector] CSS 选择器
 * @param {boolean} [target.scroll] 读 rect 前先把元素滚到视口中心，指针动作要它
 * @returns {Promise<{ url: string, title: string, element: object }>} 元素与其所在页面
 */
export async function elementAt(
	tabId,
	{ ref, selector, scroll, point, replacing } = {},
) {
	requireOptionalString(ref, "ref");
	requireOptionalString(selector, "selector");
	return await runPage(tabId, "inspect", {
		ref,
		selector,
		scroll,
		point,
		replacing,
	});
}

/**
 * 拍一次基线。改元素的动作前调它，`changesSince` 从这里开始比。
 * @param {number} tabId 标签 id
 */
export async function markBaseline(tabId) {
	const payload = await runPage(tabId, "collect", { light: true });
	return rowsOf(payload);
}

/**
 * 与动作前的临时基线比出增删改，不推进读取快照的基线。
 * 传入动作后的 payload 时不再重新采集。
 * @param {number} tabId 标签 id
 * @param {ReturnType<typeof rowsOf>} baseline 动作前的元素
 * @param {object} [payload] 动作后已经采到的完整 payload
 * @returns {Promise<{ added: number, removed: number, updated: number, lines?: string[] }>} 变更量与变更行
 */
export async function changesSince(tabId, baseline, payload) {
	const current = payload ?? (await runPage(tabId, "collect", { light: true }));
	const { lines, ...counts } = summarizeChanges(baseline, rowsOf(current));
	return lines.length > 0 ? { ...counts, lines } : counts;
}

/** 按模式裁剪采集结果。空字段不出现，refs 不重复 fields/headings/changes。 */
function format(
	payload,
	{ mode, query, offset, maxElements, textChars, limit = textChars, changes },
) {
	const head = { mode, url: payload.url, title: payload.title };
	if (mode === "changes") return { ...head, changes: pruneChanges(changes) };
	if (mode === "text") {
		const needle = query?.trim().toLowerCase();
		const body = String(payload.bodyText ?? "");
		const filtered = needle
			? body
					.split("\n")
					.filter((line) => line.toLowerCase().includes(needle))
					.join("\n")
			: body;
		const end = offset + Math.min(limit, textChars, FULL_LIMIT);
		const chunk = filtered.slice(offset, end);
		const snapshot = {
			...head,
			text:
				!offset && !needle && limit === textChars
					? withHeadings(payload, chunk)
					: chunk,
			truncated: filtered.length > end,
			...(filtered.length > end ? { nextOffset: end } : {}),
		};
		if (needle && !filtered) snapshot.hints = ["no matching text"];
		const blocked = blockedFrameHints(payload);
		if (blocked.length > 0)
			snapshot.hints = [...(snapshot.hints ?? []), ...blocked];
		return snapshot;
	}
	const all = Array.isArray(payload.elements) ? payload.elements : [];
	const ranked = rank(all, query);
	const elements = ranked.slice(0, maxElements);
	if (mode === "refs" && query?.trim()) {
		const needle = query.trim().toLowerCase();
		const matched = String(payload.bodyText ?? "")
			.split("\n")
			.filter((line) => line.toLowerCase().includes(needle))
			.map((line) => excerptAround(line, needle));
		const matchedText = matched.join("\n");
		const cap = Math.min(limit, textChars, FULL_LIMIT);
		const text = matchedText.slice(0, cap);
		const hints = hintsFor(payload, ranked, elements, {
			query,
			maxElements,
			hasText: text !== "",
		});
		const snapshot = { ...head, elements };
		if (text !== "") snapshot.text = text;
		if (matchedText.length > cap) {
			snapshot.truncated = true;
			snapshot.hints = [
				...(hints ?? []),
				`text matches truncated at ${cap} chars; narrow query`,
			];
		} else withOptionalHints(snapshot, hints);
		return snapshot;
	}
	const hints = hintsFor(payload, ranked, elements, { query, maxElements });
	if (elements.length > 0)
		return withOptionalHints({ ...head, elements }, hints);
	const summary = String(payload.bodyText ?? "").slice(0, SUMMARY_LIMIT);
	const snapshot = { ...head, elements };
	if (summary !== "") snapshot.summary = summary;
	return withOptionalHints(snapshot, hints);
}

/** query 命中行只留命中附近，避免一整段连写正文把结果撑大。 */
function excerptAround(line, needle) {
	const limit = 180;
	if (line.length <= limit) return line;
	const at = Math.max(0, line.toLowerCase().indexOf(needle));
	const after = Math.max(0, limit - Math.min(at, 60) - needle.length);
	const start = Math.max(0, at - 60);
	const end = Math.min(line.length, at + needle.length + after);
	return `${start > 0 ? "…" : ""}${line.slice(start, end)}${end < line.length ? "…" : ""}`;
}

function withOptionalHints(snapshot, hints) {
	if (hints.length > 0) snapshot.hints = hints;
	return snapshot;
}

function pruneChanges(changes) {
	const pruned = {
		added: changes?.added ?? 0,
		removed: changes?.removed ?? 0,
		updated: changes?.updated ?? 0,
	};
	const lines = (changes?.lines ?? []).filter((line) => line !== "");
	if (lines.length > 0) pruned.lines = lines;
	if (changes?.note !== undefined && changes.note !== "")
		pruned.note = changes.note;
	return pruned;
}

/**
 * 下一步该做什么。只给能动手的提示，字段本身已经说明了页面内容。
 * @returns {string[]} 提示
 */
function hintsFor(payload, ranked, elements, { query, maxElements, hasText }) {
	const hints = [];
	const total = Array.isArray(payload.elements) ? payload.elements.length : 0;
	if (query && elements.length === 0 && !hasText)
		hints.push(`no element matched query "${query.slice(0, 60)}"`);
	else if (total === 0) hints.push("no interactive elements found");
	else if (ranked.length > elements.length)
		hints.push(
			`${ranked.length - elements.length} more elements omitted; narrow with query or raise maxElements (${maxElements})`,
		);
	hints.push(...blockedFrameHints(payload));
	return hints;
}

function blockedFrameHints(payload) {
	const count = Number(payload.blockedFrames ?? 0);
	if (!Number.isFinite(count) || count <= 0) return [];
	return [`${count} cross-origin frame${count === 1 ? "" : "s"} not inspected`];
}

/** 标题树在前，正文在后。正文截到 `textChars`。 */
function withHeadings(payload, body) {
	const headings = Array.isArray(payload.headings) ? payload.headings : [];
	const tree = headings.map(
		(heading) => `${"#".repeat(heading.level)} ${heading.text}`,
	);
	const text = [...tree, body].filter(Boolean).join("\n");
	return text.length > FULL_LIMIT ? body : text;
}

/**
 * 按 `query` 的 token 给元素打分。整串命中加分最多，整词命中次之。
 * @returns {object[]} 排好序的元素
 */
function rank(elements, query) {
	if (!query) return elements;
	const needle = query.toLowerCase();
	const tokens = needle.split(/\s+/).filter(Boolean);
	return elements
		.map((element, index) => ({
			element,
			index,
			score: scoreOf(element, needle, tokens),
		}))
		.filter((entry) => entry.score > 0)
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.map((entry) => entry.element);
}

function scoreOf(element, needle, tokens) {
	const name = String(element.name ?? "").toLowerCase();
	const haystack =
		`${name} ${element.text ?? ""} ${element.tag} ${element.role ?? ""} ${element.type ?? ""}`.toLowerCase();
	if (
		!haystack.includes(needle) &&
		!tokens.some((token) => haystack.includes(token))
	)
		return 0;
	let score = name === needle ? 10 : 0;
	if (haystack.includes(needle)) score += 2;
	const words = new Set(haystack.split(/\s+/));
	for (const token of tokens)
		score += words.has(token) ? 3 : haystack.includes(token) ? 1 : 0;
	return score;
}

/** 注入采集脚本，再在页面里跑它。 */
async function runPage(tabId, op, args) {
	try {
		await injectScriptFile({ tabId, path: SNAPSHOT_FILE });
	} catch (error) {
		throw new Error(`page_error: ${messageOf(error)}`);
	}
	const [first] = await executeScriptWithFallback({
		tabId,
		func: runPageScript,
		args: [{ op, args }],
		world: "MAIN",
	});
	const envelope = first?.result;
	if (!envelope?.ok)
		throw new Error(
			`page_error: ${envelope?.error ?? "page script returned nothing"}`,
		);
	return envelope.value;
}

/** 在页面里跑采集脚本。字符串化后经 CDP 送去时也成立，所以不能引用模块作用域。 */
function runPageScript({ op, args }) {
	try {
		const page = globalThis.__piChromeSnapshotPage;
		if (!page || typeof page[op] !== "function")
			throw new Error(
				`page script did not install __piChromeSnapshotPage.${op}`,
			);
		return { ok: true, value: page[op](args) };
	} catch (error) {
		return { ok: false, error: String(error?.message ?? error) };
	}
}

/**
 * 读出上一次的基线，写入这一次的，再给出差异。
 * @returns {Promise<{ added: number, removed: number, updated: number, lines: string[], note?: string }>} 差异
 */
async function takeChanges(tabId, payload) {
	const key = `${BASELINE_PREFIX}${tabId}`;
	const current = rowsOf(payload);
	const previous = (await chrome.storage.session.get(key))?.[key];
	await writeBaseline(tabId, current);
	if (!Array.isArray(previous) || !previous.every(Array.isArray))
		return {
			added: 0,
			removed: 0,
			updated: 0,
			lines: [],
			note: "no previous snapshot",
		};
	return summarizeChanges(previous, current);
}

async function writeBaseline(tabId, rows) {
	await chrome.storage.session.set({
		[`${BASELINE_PREFIX}${tabId}`]: rows,
	});
}

/** 以 ref 区分同名控件。只存可见标签与状态，不保存坐标或输入值。 */
function rowsOf(payload) {
	return (payload.elements ?? []).map((element) => {
		const { ref, role, tag, name, text } = element;
		const label =
			name && name !== text ? [name, text].filter(Boolean).join(" ") : text;
		const states = STATE_KEYS.filter((key) => element[key] === true);
		return [
			ref,
			[role || tag, label && JSON.stringify(label), ...states]
				.filter(Boolean)
				.join(" "),
		];
	});
}

function summarizeChanges(previous, current) {
	const before = new Map(previous);
	const lines = [];
	let added = 0;
	let updated = 0;
	for (const [ref, label] of current) {
		if (!before.has(ref)) {
			added++;
			lines.push(`+ ${ref} ${label}`);
		} else if (before.get(ref) !== label) {
			updated++;
			lines.push(`~ ${ref} ${label}`);
		}
		before.delete(ref);
	}
	for (const [ref, label] of before) lines.push(`- ${ref} ${label}`);
	const counts = { added, removed: before.size, updated };
	return { ...counts, lines: limitLines(lines, changedHeader(counts)) };
}

function changedHeader({ added, removed, updated }) {
	return `changed: +${added} -${removed} ~${updated}`;
}

function noteOf(dropped) {
	return `note: ${dropped} more changes dropped`;
}

/**
 * 溢出时停止。预算把首行 `changed:` 与每行缩进都算进去，整块不超过 600 字符；
 * 末行注明丢了几条，也占预算。
 */
function limitLines(lines, header) {
	const budget = CHANGES_CHARS - header.length;
	const kept = [];
	let used = 0;
	for (const line of lines) {
		if (kept.length >= CHANGES_MAX) break;
		const cost = renderedLineCost(line);
		if (used + cost > budget) break;
		kept.push(line);
		used += cost;
	}
	let dropped = lines.length - kept.length;
	while (dropped > 0) {
		const note = noteOf(dropped);
		const noteCost = renderedLineCost(note);
		if (used + noteCost <= budget) {
			kept.push(note);
			break;
		}
		if (kept.length === 0) break;
		const last = kept.pop();
		used -= renderedLineCost(last);
		dropped += 1;
	}
	return kept;
}

/** 续行：换行、两格缩进，加行本身。 */
function renderedLineCost(line) {
	return line.length + 3;
}

function requirePositive(value, name) {
	if (!Number.isInteger(value) || value <= 0)
		throw new Error(`bad_args: ${name} must be a positive integer`);
}

function requireOptionalString(value, name) {
	if (value !== undefined && typeof value !== "string")
		throw new Error(`bad_args: ${name} must be a string`);
}

function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}
