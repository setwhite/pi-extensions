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
/** 各行里同名控件超过这个数就折叠，只留前几个做样本。 */
const MAX_REPEATS = 8;
const REPEAT_SAMPLES = 3;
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
 * @param {string | string[]} [params.query] 不分大小写子串查找，数组命中任一关键词
 * @param {string} [params.ref] 深查的元素 ref
 * @param {string} [params.selector] 深查的 CSS 选择器，同时给 ref 时以 ref 为准
 * @param {boolean} [params.overview] 在无过滤 refs 旁附正文节选
 * @param {boolean} [params.rows] refs 按行理解页面：过滤词也匹配控件所在行，各行重复的同名控件折叠
 * @param {number} params.maxElements 元素上限
 * @param {number} params.textChars `text` 模式的正文上限
 * @returns {Promise<object>} 按模式裁剪过的快照
 */
export async function snapshotPage({
	tabId,
	mode = "refs",
	query,
	overview,
	rows,
	offset,
	limit,
	ref,
	selector,
	maxElements,
	textChars,
} = {}) {
	requireOptionalString(ref, "ref");
	requireOptionalString(selector, "selector");
	requireOptionalQuery(query, "query");
	if (ref || selector) {
		if (!MODES.has(mode)) throw new Error(`bad_args: unknown mode: ${mode}`);
		requirePositive(maxElements, "maxElements");
		requirePositive(textChars, "textChars");
		const target = await runPage(tabId, "inspect", { ref, selector });
		return {
			tabId,
			mode,
			url: target.url,
			title: target.title,
			element: target.element,
		};
	}
	const payload = await collectPage(tabId, { mode, query, overview, rows });
	return await snapshotFromPayload(tabId, payload, {
		mode,
		query,
		overview,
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
 * @param {{ mode?: string, query?: string | string[], overview?: boolean, offset?: number, limit?: number, maxElements: number, textChars: number }} options 模式与上限
 * @returns {Promise<object>} 按模式裁剪过的快照
 */
export async function snapshotFromPayload(
	tabId,
	payload,
	{
		mode = "refs",
		query,
		overview,
		offset = 0,
		limit,
		maxElements,
		textChars,
	} = {},
) {
	if (!MODES.has(mode)) throw new Error(`bad_args: unknown mode: ${mode}`);
	requirePositive(maxElements, "maxElements");
	requirePositive(textChars, "textChars");
	requireOptionalQuery(query, "query");
	const changes = await takeChanges(tabId, payload);
	return {
		tabId,
		...format(payload, {
			mode,
			query,
			overview,
			offset,
			limit,
			maxElements,
			textChars,
			changes,
		}),
	};
}

/**
 * 采一次完整 payload。供请求复用与外部调用。
 * @param {number} tabId 标签 id
 * @param {{ mode?: string, query?: string | string[], overview?: boolean, rows?: boolean }} options 采集选项
 * @returns {Promise<object>} 页面采集结果
 */
export async function collectPage(
	tabId,
	{ mode = "refs", query, overview, rows, fieldRef, fieldText } = {},
) {
	requireOptionalQuery(query, "query");
	const needles = queryNeedles(query);
	const hasQuery = needles.length > 0;
	const light = mode === "changes" || (mode === "refs" && hasQuery);
	return await runPage(tabId, "collect", {
		...(light && { light }),
		...(fieldRef && { fieldRef, fieldText }),
		...(mode === "refs" && rows === true && { markRows: true }),
		...(mode === "refs" && overview === true && { lines: true }),
		...(light && mode === "refs" && { observe: true }),
		...(mode === "refs" &&
			hasQuery && {
				text: true,
				lines: true,
				hrefs: true,
				...(rows === true && { rows: needles }),
			}),
		...(mode === "text" && {
			observe: false,
			lines: hasQuery,
			main: !hasQuery,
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
export async function markBaseline(tabId, trackText = false) {
	const payload = await runPage(tabId, "collect", {
		light: true,
		...(trackText && { text: true, main: true }),
	});
	return { rows: rowsOf(payload), bodyText: payload.bodyText };
}

/**
 * 与动作前的临时基线比出增删改，不推进读取快照的基线。
 * 传入动作后的 payload 时不再重新采集。
 * @param {number} tabId 标签 id
 * @param {Awaited<ReturnType<typeof markBaseline>>} baseline 动作前的元素
 * @param {object} [payload] 动作后已经采到的完整 payload
 * @returns {Promise<{ added: number, removed: number, updated: number, lines?: string[] }>} 变更量与变更行
 */
export async function changesSince(tabId, baseline, payload) {
	const current = payload ?? (await runPage(tabId, "collect", { light: true }));
	const { lines, ...counts } = summarizeChanges(baseline.rows, rowsOf(current));
	return lines.length > 0 ? { ...counts, lines } : counts;
}

/** 按模式裁剪采集结果。空字段不出现，refs 不重复 fields/headings/changes。 */
function format(
	payload,
	{
		mode,
		query,
		overview,
		offset,
		maxElements,
		textChars,
		limit = textChars,
		changes,
	},
) {
	const head = { mode, url: payload.url, title: payload.title };
	const needles = queryNeedles(query);
	if (mode === "changes") return { ...head, changes: pruneChanges(changes) };
	if (mode === "text") {
		const body = String(payload.bodyText ?? "");
		const filtered =
			needles.length > 0
				? body
						.split("\n")
						.filter((line) => matchNeedle(line, needles) !== undefined)
						.join("\n")
				: body;
		const end = offset + Math.min(limit, textChars, FULL_LIMIT);
		const chunk = filtered.slice(offset, end);
		const snapshot = {
			...head,
			text:
				!offset && needles.length === 0 && limit === textChars
					? withHeadings(payload, chunk)
					: chunk,
			truncated: filtered.length > end,
			...(filtered.length > end ? { nextOffset: end } : {}),
		};
		if (needles.length > 0 && !filtered) snapshot.hints = ["no matching text"];
		const blocked = blockedFrameHints(payload);
		if (blocked.length > 0)
			snapshot.hints = [...(snapshot.hints ?? []), ...blocked];
		return snapshot;
	}
	const all = Array.isArray(payload.elements) ? payload.elements : [];
	const ranked = rank(
		all.filter((element) => !element.behind),
		query,
	);
	// 先折叠再截断，否则一张长表会把它后面的控件全挤掉。
	const { kept, repeats } = collapseRepeats(ranked);
	const elements = kept.slice(0, maxElements);
	if (mode === "refs" && needles.length > 0) {
		const matched = String(payload.bodyText ?? "")
			.split("\n")
			.flatMap((line) => {
				const needle = matchNeedle(line, needles);
				return needle === undefined ? [] : [excerptAround(line, needle)];
			});
		const matchedText = matched.join("\n");
		const cap = Math.min(limit, textChars, FULL_LIMIT);
		const text = matchedText.slice(0, cap);
		const hints = hintsFor(payload, kept, elements, {
			repeats,
			query,
			needles,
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
	const hints = hintsFor(payload, kept, elements, {
		repeats,
		query,
		needles,
		maxElements,
	});
	if (overview === true) {
		const excerpt = overviewText(
			payload,
			elements,
			Math.min(limit, textChars, 240),
		);
		return withOptionalHints({ ...head, elements, ...excerpt }, hints);
	}
	if (elements.length > 0)
		return withOptionalHints({ ...head, elements }, hints);
	const summary = String(payload.bodyText ?? "").slice(0, SUMMARY_LIMIT);
	const snapshot = { ...head, elements };
	if (summary !== "") snapshot.summary = summary;
	return withOptionalHints(snapshot, hints);
}

// 正文已由同一次采集排除隐藏内容和输入值。跳过控件列表已有的行。
function overviewText(payload, elements, cap) {
	const labels = new Set(elements.flatMap((el) => [el.name, el.text]));
	let summary = "";
	const body = payload.modalText || (payload.bodyText ?? "");
	for (const line of body.split("\n")) {
		if (!line || labels.has(line)) continue;
		summary += (summary ? "\n" : "") + line;
		if (summary.length > cap)
			return {
				summary: summary.slice(0, cap).replace(/[\uD800-\uDBFF]$/, ""),
				truncated: true,
			};
	}
	return summary ? { summary } : {};
}

/**
 * 折叠各行里重复的同名控件。它们可以用行文字过滤找回，逐个列出只占上下文。
 * 按行命中的和处于选中、展开状态的照留。没有采集 `inRow` 时不折叠。
 */
function collapseRepeats(elements) {
	const keyOf = (el) =>
		el.inRow && !el.row && !el.checked && !el.selected && !el.expanded
			? JSON.stringify([el.role || el.tag, el.name || el.text])
			: undefined;
	const groups = new Map();
	for (const element of elements) {
		const key = keyOf(element);
		if (key) groups.set(key, (groups.get(key) ?? 0) + 1);
	}
	const seen = new Map();
	const kept = elements.filter((element) => {
		const key = keyOf(element);
		if (!key || groups.get(key) <= MAX_REPEATS) return true;
		seen.set(key, (seen.get(key) ?? 0) + 1);
		return seen.get(key) <= REPEAT_SAMPLES;
	});
	const repeats = [...seen].map(([key, count]) => {
		const [role, name] = JSON.parse(key);
		return `+${count - REPEAT_SAMPLES} more ${role} ${JSON.stringify(name)} in rows; find one with ["read","text in its row"]`;
	});
	return { kept, repeats };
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
function hintsFor(
	payload,
	ranked,
	elements,
	{ repeats = [], query, needles = queryNeedles(query), maxElements, hasText },
) {
	const hints = [...repeats];
	const all = Array.isArray(payload.elements) ? payload.elements : [];
	const total = all.length;
	const behind = rank(
		all.filter((element) => element.behind),
		query,
	).length;
	if (needles.length > 0 && elements.length === 0 && !hasText)
		hints.push(`no element matched query "${queryText(query).slice(0, 60)}"`);
	else if (total === 0) hints.push("no interactive elements found");
	else if (ranked.length > elements.length)
		hints.push(
			`${ranked.length - elements.length} more elements omitted; narrow with query or raise maxElements (${maxElements})`,
		);
	if (behind > 0)
		hints.push(`${behind} controls behind the open dialog not listed`);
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
 * 按 `query` 的子串给元素打分。数组表示命中任一关键词；精确名称优先，只命中所在行的排最后。
 * @returns {object[]} 排好序的元素
 */
function rank(elements, query) {
	const needles = queryNeedles(query);
	if (needles.length === 0) return elements;
	return elements
		.map((element, index) => ({
			element,
			index,
			score: scoreOf(element, needles),
		}))
		.filter((entry) => entry.score > 0)
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.map((entry) => entry.element);
}

function scoreOf(element, needles) {
	const name = String(element.name ?? "").toLowerCase();
	const text = String(element.text ?? "").toLowerCase();
	const haystack =
		`${name} ${text} ${element.tag} ${element.role ?? ""} ${element.type ?? ""}`.toLowerCase();
	const hits = needles.filter((needle) => haystack.includes(needle));
	if (hits.length === 0) return element.row ? 0.5 : 0;
	let score = 0;
	for (const needle of hits) {
		if (name === needle) score += 10;
		else if (name.startsWith(needle)) score += 6;
		else if (name.includes(needle)) score += 4;
		else if (text.includes(needle)) score += 2;
		else score += 1;
	}
	return score;
}

function queryNeedles(query) {
	const values = Array.isArray(query)
		? query
		: query === undefined
			? []
			: [query];
	return values
		.filter((value) => typeof value === "string")
		.map((value) => value.trim().toLowerCase())
		.filter((value) => value !== "");
}

function queryText(query) {
	if (Array.isArray(query)) return query.join(", ");
	return typeof query === "string" ? query : "";
}

function matchNeedle(line, needles) {
	const lower = line.toLowerCase();
	return needles.find((needle) => lower.includes(needle));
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

function requireOptionalQuery(value, name) {
	if (value === undefined) return;
	if (typeof value === "string") return;
	if (
		!Array.isArray(value) ||
		value.length === 0 ||
		value.some((item) => typeof item !== "string")
	)
		throw new Error(
			`bad_args: ${name} must be a string or non-empty string array`,
		);
}

function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}
