import {
	collectFrames,
	frameOf,
	inspectInFrame,
	run as runInFrame,
} from "../frames.js";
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
/** 采集正文的一组选项：分行、标出标题、去掉站点导航。 */
const CONTENT = { lines: true, outline: true, content: true };
/** 动作后新增正文的上限。 */
const NEW_TEXT_CHARS = 1500;
/** 变更列表里，同名新增只留这么多个；有新增时，移除也只举这么多例。 */
const CHANGE_SAMPLES = 3;
/** 过滤正文时单行的上限。更长的段落只留命中附近。 */
const MATCH_LINE_CHARS = 400;
/** 命中行不超过这个长度时，按标签处理，附上下一行。 */
const LABEL_LINE_CHARS = 40;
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
 * @param {number} [params.overview] 在无过滤 refs 旁附这么多字符的正文
 * @param {boolean} [params.outline] `text` 按行给出，标题带级别和链接引用，不含站点导航；过滤时附所在标题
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
	outline,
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
	const payload = await collectPage(tabId, {
		mode,
		query,
		overview,
		outline,
		rows,
	});
	return await snapshotFromPayload(tabId, payload, {
		mode,
		query,
		overview,
		outline,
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
 * @param {{ mode?: string, query?: string | string[], overview?: number, offset?: number, limit?: number, maxElements: number, textChars: number }} options 模式与上限
 * @returns {Promise<object>} 按模式裁剪过的快照
 */
export async function snapshotFromPayload(
	tabId,
	payload,
	{
		mode = "refs",
		query,
		overview,
		outline,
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
			outline,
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
 * @param {{ mode?: string, query?: string | string[], overview?: number, outline?: boolean, rows?: boolean, diffText?: boolean }} options 采集选项
 * @returns {Promise<object>} 页面采集结果
 */
export async function collectPage(
	tabId,
	{
		mode = "refs",
		query,
		overview,
		outline,
		rows,
		fieldRef,
		fieldText,
		diffText,
	} = {},
) {
	requireOptionalQuery(query, "query");
	const needles = queryNeedles(query);
	const hasQuery = needles.length > 0;
	const light = mode === "changes" || (mode === "refs" && hasQuery);
	return await runPage(tabId, "collect", {
		...(light && { light }),
		...(outline === true &&
			!diffText &&
			(hasQuery || mode === "text") && {
				grouped: hasQuery ? "filter" : "text",
			}),
		...(fieldRef && { fieldRef, fieldText }),
		...(mode === "refs" && rows === true && { markRows: true }),
		...(mode === "refs" && overview > 0 && { ...CONTENT, hrefs: true }),
		...(diffText && { text: true, ...CONTENT }),
		...(light && mode === "refs" && { observe: true }),
		...(mode === "refs" &&
			hasQuery && {
				text: true,
				lines: true,
				...(outline === true && { outline: true }),
				hrefs: true,
				...(rows === true && { rows: needles }),
			}),
		...(mode === "text" && {
			observe: false,
			lines: hasQuery || outline === true,
			// 标出导航后不必再限定 main：邮件列表这类内容常在它外面。
			main: !hasQuery && outline !== true,
			...(outline === true && { outline: true, content: !hasQuery }),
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
	const args = { ref, selector, scroll, point, replacing };
	const frame = ref && frameOf(tabId, ref);
	return frame
		? await inspectInFrame(tabId, frame, args)
		: await runPage(tabId, "inspect", args);
}

/**
 * 在原生下拉框里按名称选一项。
 * @param {number} tabId 标签 id
 * @param {{ ref?: string, selector?: string, text: string }} target 定位与选项名
 * @returns {Promise<{ option: string } | null>} 选中的项；不是下拉框时为 null
 */
export async function chooseOption(tabId, target) {
	const frame = target.ref && frameOf(tabId, target.ref);
	return frame
		? await runInFrame(tabId, frame, "choose", target)
		: await runPage(tabId, "choose", target);
}

/**
 * 拍一次基线。改元素的动作前调它，`changesSince` 从这里开始比。
 * @param {number} tabId 标签 id
 */
export async function markBaseline(tabId, { trackText, diffText } = {}) {
	const payload = await runPage(tabId, "collect", {
		light: true,
		...(trackText && { text: true, main: true }),
		...(diffText && { text: true, ...CONTENT }),
	});
	return {
		rows: rowsOf(payload),
		bodyText: payload.bodyText,
		url: payload.url,
	};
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
	const text = newText(baseline.bodyText, current.bodyText);
	return {
		...counts,
		...(lines.length > 0 && { lines }),
		...(text && { text }),
	};
}

/** 动作后多出来的正文行。「加载更多」只列新按钮没有用，要给出新内容本身。 */
function newText(before, after) {
	if (typeof before !== "string" || typeof after !== "string") return "";
	const left = new Map();
	for (const line of before.split("\n"))
		left.set(line, (left.get(line) ?? 0) + 1);
	const fresh = after.split("\n").filter((line) => {
		const count = left.get(line) ?? 0;
		if (count > 0) left.set(line, count - 1);
		return count === 0;
	});
	return clipLines(fresh, NEW_TEXT_CHARS).text;
}

/** 按整行截断。至少留一行的开头。 */
function clipLines(lines, cap) {
	const text = lines.join("\n");
	if (text.length <= cap) return { text, truncated: false };
	const end = text.lastIndexOf("\n", cap);
	return {
		text: text.slice(0, end > 0 ? end : cap).replace(/[\uD800-\uDBFF]$/, ""),
		truncated: true,
	};
}

/** 按模式裁剪采集结果。空字段不出现，refs 不重复 fields/headings/changes。 */
function format(
	payload,
	{
		mode,
		query,
		overview,
		outline,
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
			needles.length === 0
				? body
				: outline
					? matchesInContext(payload, needles, textChars)
					: body
							.split("\n")
							.filter((line) => matchNeedle(line, needles) !== undefined)
							.join("\n");
		const end = offset + Math.min(limit, textChars, FULL_LIMIT);
		const chunk = filtered.slice(offset, end);
		const snapshot = {
			...head,
			text:
				!outline && !offset && needles.length === 0 && limit === textChars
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
	const { kept, repeats } = collapseRepeats(
		overview ? navLast(ranked) : ranked,
	);
	const elements = kept.slice(0, maxElements);
	if (mode === "refs" && needles.length > 0) {
		const cap = Math.min(limit, textChars, FULL_LIMIT);
		const matchedText = outline
			? matchesInContext(payload, needles, cap)
			: String(payload.bodyText ?? "")
					.split("\n")
					.flatMap((line) => {
						const needle = matchNeedle(line, needles);
						return needle === undefined ? [] : [excerptAround(line, needle)];
					})
					.join("\n");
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
	if (overview > 0) {
		const excerpt = overviewText(
			payload,
			Math.min(limit, textChars, overview),
			kept.slice(maxElements),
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

/**
 * 控件旁的正文。标题留着：列表里的数据要跟着标题才看得懂。
 * 只由控件名拼成的行（工具条、按钮组）已经在控件清单里，跳过。
 */
function overviewText(payload, cap, omitted) {
	const words = new Set();
	for (const { name, text, role } of payload.elements)
		if (role !== "heading")
			for (const label of [name, text])
				for (const word of String(label ?? "").split(" ")) words.add(word);
	const body = payload.modalText || (payload.bodyText ?? "");
	const lines = body
		.split("\n")
		.filter(
			(line) =>
				line &&
				(/^#+ /.test(line) ||
					!line.split(" ").every((word) => words.has(word))),
		);
	// 被控件条数上限挡住的提示也被上面的正文去重滤掉了。各取末条，仍用原正文预算。
	const notices = [];
	for (const role of ["alert", "status"]) {
		const notice = omitted.findLast(
			(el) => el.role === role && (el.text || el.name),
		);
		if (notice) notices.push(`${role}: ${notice.text || notice.name}`);
	}
	// 分开裁剪，否则首段过长时只会剩下提示行。
	const extra = clipLines(notices, lines.length ? Math.floor(cap / 2) : cap);
	const rest = clipLines(
		lines,
		extra.text ? Math.max(0, cap - extra.text.length - 1) : cap,
	);
	const summary = [extra.text, rest.text].filter(Boolean).join("\n");
	return summary
		? {
				summary,
				...((extra.truncated || rest.truncated) && { truncated: true }),
			}
		: {};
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

/** 站点导航的链接排到最后，截断时先丢它们。搜索框和按钮留在原位。 */
function navLast(elements) {
	const isNavLink = (el) => el.nav && el.role === "link";
	return [
		...elements.filter((el) => !isNavLink(el)),
		...elements.filter(isNavLink),
	];
}

/** 标题和记录都是边界。先选出命中行，再补上下文，以免把另一个命中裁成行首。 */
function matchesInContext(payload, needles, budget) {
	const blocks = String(payload.bodyText ?? "").split("\n\n");
	const matches = [];
	let extra = 0;
	let size = 0;
	for (const [blockIndex, block] of blocks.entries()) {
		for (const section of block.split(/\n(?=#+ )/)) {
			const lines = section.split("\n");
			const hits = lines.map((line) => matchNeedle(line, needles));
			if (!hits.some(Boolean)) continue;
			const selected = lines
				.flatMap((line, index) => {
					const needle = hits[index];
					const heading = index === 0 && /^#+ /.test(line);
					const value =
						hits[index - 1] && lines[index - 1].length <= LABEL_LINE_CHARS;
					return needle || heading || value
						? [excerptAround(line, needle ?? "", MATCH_LINE_CHARS)]
						: [];
				})
				.join("\n");
			const context =
				payload.records?.[blockIndex] && section.length <= MATCH_LINE_CHARS
					? section
					: selected;
			size += context.length + (matches.length ? 2 : 0);
			matches.push({ selected, context });
			extra += context.length - selected.length;
		}
	}
	// 多条记录同时命中时，不让补充的正文挤占后面的命中。
	const expand = extra <= MATCH_LINE_CHARS && size <= budget;
	return matches
		.map(({ selected, context }) => (expand ? context : selected))
		.join("\n\n");
}

/** query 命中行只留命中附近，避免一整段连写正文把结果撑大。 */
function excerptAround(line, needle, limit = 180) {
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
	const { value } = envelope;
	if (op === "collect" && value?.frames)
		await collectFrames(tabId, value, args);
	return value;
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
		const { ref, role, tag, name, text, choice } = element;
		const label =
			name && name !== text ? [name, text].filter(Boolean).join(" ") : text;
		const states = STATE_KEYS.filter(
			(key) =>
				element[key] === true && !(key === "filled" && choice !== undefined),
		);
		return [
			ref,
			[
				role || tag,
				label && JSON.stringify(label),
				choice && `= ${choice}`,
				...states,
			]
				.filter(Boolean)
				.join(" "),
		];
	});
}

function summarizeChanges(previous, current) {
	const before = new Map(previous);
	const added = [];
	const updated = [];
	for (const [ref, label] of current) {
		if (!before.has(ref)) added.push({ ref, label });
		else if (before.get(ref) !== label) updated.push({ ref, label });
		before.delete(ref);
	}
	const counts = {
		added: added.length,
		removed: before.size,
		updated: updated.length,
	};
	// 重绘会换掉一批引用而内容不变。互相抵消后，剩下的才是用户看得到的变化。
	const gone = new Map();
	for (const [ref, label] of before)
		gone.set(label, [...(gone.get(label) ?? []), ref]);
	const fresh = added.filter(({ label }) => !gone.get(label)?.shift());
	const redrawn = added.length - fresh.length;
	const removed = [...gone].flatMap(([label, refs]) =>
		refs.map((ref) => ({ ref, label })),
	);
	const urgent = ({ label }) => (/^(status|alert)\b/.test(label) ? 0 : 1);
	const lines = [
		...collapseSame(fresh)
			.sort((a, b) => urgent(a) - urgent(b))
			.map(({ ref, label }) => `+ ${ref} ${label}`),
		...updated.map(({ ref, label }) => `~ ${ref} ${label}`),
		...removed
			.slice(0, fresh.length || redrawn ? CHANGE_SAMPLES : undefined)
			.map(({ ref, label }) => `- ${ref} ${label}`),
	];
	if (redrawn > 0) lines.push(`${redrawn} redrawn; read again for their refs`);
	return { ...counts, lines: limitLines(lines, changedHeader(counts)) };
}

/** 新增一串同名控件时只留前几个。 */
function collapseSame(items) {
	const seen = new Map();
	return items.filter(({ label }) => {
		seen.set(label, (seen.get(label) ?? 0) + 1);
		return seen.get(label) <= CHANGE_SAMPLES;
	});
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
