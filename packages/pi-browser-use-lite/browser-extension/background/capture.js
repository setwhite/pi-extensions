/**
 * 日志捕获：用 CDP 事件流记 console 与 network，按标签存一份。
 * 缓冲区在后台而不是页面里，所以同一标签再导航一次也不会丢。
 */

import { watchDialogs } from "./dialog.js";
import { watchFrames } from "./frames.js";
import {
	attach,
	attachmentOf,
	detachTab,
	sendCommand,
} from "./input/debugger.js";
import { isTabControlled, trackedTabIds } from "./target.js";

const KEY_PREFIX = "capture.logs.";
const CONSOLE_LIMIT = 500;
const NETWORK_LIMIT = 1_000;
const BODY_LIMIT = 200_000;
/** tabId → { console, network, starts, attachment, offReason, saveError } */
const buffers = new Map();
/** 决定页面内容的请求类型。图片、媒体和埋点不影响可读内容。 */
const CONTENT_TYPES = new Set(["Document", "Script", "XHR", "Fetch"]);
/** 挂得更久的多半是长轮询，不再当作页面还在加载。 */
const LOADING_MAX_MS = 3_000;
/** 响应头到了以后等正文的上限。页面不读正文时，浏览器永远不报完成。 */
const BODY_MAX_MS = 500;
/** 动作后这段时间内打开的子页，视为动作打开的。 */
const CHILD_TAB_MS = 5_000;
/** tabId → requestId → 发起时刻。只供判断页面是否安静，不落盘。 */
const loading = new Map();
/** 正在从存储里读的缓冲区。两个调用同时到时共用同一次读，不各建一份。 */
const pending = new Map();
/** tabId → { busy, again }：同一标签同时只写一次，写的过程中来的事件合并成一次补写。 */
const saves = new Map();
let subscribed = false;

subscribe();

/** 事件监听在模块加载时注册，service worker 才会被它们唤醒。 */
function subscribe() {
	const debuggerApi = globalThis.chrome?.debugger;
	if (subscribed || debuggerApi === undefined) return;
	subscribed = true;
	debuggerApi.onEvent.addListener(onEvent);
	debuggerApi.onDetach.addListener(onDetach);
	globalThis.chrome?.tabs?.onRemoved?.addListener(onTabRemoved);
	globalThis.chrome?.tabs?.onCreated?.addListener(onTabCreated);
}

/**
 * 动作打开的子页一出现就开抓。等到它成为 target 再抓，首批接口请求已经发出，
 * 看不到它们就会把空外壳当成加载完的页面。用户自己开的标签不碰。
 */
function onTabCreated({ id, openerTabId }) {
	const actedAt = buffers.get(openerTabId)?.actedAt;
	if (actedAt !== undefined && Date.now() - actedAt < CHILD_TAB_MS)
		void startCapture(id);
}

/**
 * 在这个标签上开抓。已经开着就只补一次 attach，不重复开域。
 * 挂不上调试器时只记一句说明，不挡动作。
 * @param {number} tabId 标签 id
 * @returns {Promise<void>}
 */
export async function startCapture(tabId) {
	subscribe();
	const buffer = await bufferOf(tabId);
	buffer.offReason = undefined;
	buffer.saveError = undefined;
	try {
		await attach(tabId);
		const attachment = attachmentOf(tabId);
		if (buffer.attachment !== attachment) {
			await sendCommand(tabId, "Runtime.enable");
			await sendCommand(tabId, "Network.enable");
			await watchDialogs(tabId);
			// 旧版浏览器没有子会话，读不到跨域 iframe，其余照常。
			await watchFrames(tabId).catch(() => {});
			buffer.attachment = attachment;
		}
	} catch (error) {
		buffer.attachment = undefined;
		buffer.offReason = `capture is off for this tab: ${messageOf(error)}`;
	}
	await save(tabId, buffer);
}

/**
 * 清掉一个标签的日志缓冲区与持久化副本，不碰调试器。
 * 用户接管的标签在换会话复用前必须清掉旧记录。
 * @param {number} tabId 标签 id
 * @returns {Promise<void>}
 */
export async function resetCapture(tabId) {
	buffers.delete(tabId);
	pending.delete(tabId);
	saves.delete(tabId);
	try {
		await chrome.storage.session.remove(KEY_PREFIX + tabId);
	} catch {
		// 存储不可用不挡接管或清理，内存缓冲区已经丢掉。
	}
}

/**
 * 释放不再被任何会话控制的标签：清日志并摘下调试器。
 * 还有会话控制这个标签时什么都不动。
 * @param {number} tabId 标签 id
 * @returns {Promise<boolean>} 是否已释放
 */
export async function releaseCapture(tabId) {
	if (await isTabControlled(tabId)) return false;
	await resetCapture(tabId);
	await detachTab(tabId);
	return true;
}

/**
 * 释放一个窗口里不再被任何会话控制的标签。
 * @param {number} windowId 窗口 id
 * @returns {Promise<void>}
 */
export async function releaseWindowCapture(windowId) {
	for (const tab of await tabsOfWindow(windowId)) {
		if (Number.isInteger(tab.id)) await releaseCapture(tab.id);
	}
}

/** 清掉一个窗口里所有标签的旧日志，不碰调试器。 @param {number} windowId 窗口 id */
export async function resetWindowCapture(windowId) {
	for (const tab of await tabsOfWindow(windowId)) {
		if (Number.isInteger(tab.id)) await resetCapture(tab.id);
	}
}

async function tabsOfWindow(windowId) {
	return await chrome.tabs.query({ windowId }).catch(() => []);
}

/**
 * `chrome.webNavigation.onCommitted` 的处理。只抓本会话台账里的标签。
 * @param {{ tabId?: number, frameId?: number }} details 导航详情
 * @returns {Promise<void>}
 */
export async function onCommitted({ tabId, frameId } = {}) {
	if (frameId !== 0 || !Number.isInteger(tabId)) return;
	if (!(await trackedTabIds()).has(tabId)) return;
	await startCapture(tabId);
}

/**
 * 读 console 条目，最旧的在前。
 * @param {number} tabId 标签 id
 * @param {{ clear?: boolean }} [options] `clear` 读完清空
 * @returns {Promise<{ records: object[], note?: string }>} 条目与说明
 */
export async function listConsole(tabId, { clear = false } = {}) {
	const buffer = await bufferOf(tabId);
	const records = buffer.console.slice();
	if (clear) {
		buffer.console.length = 0;
		await save(tabId, buffer);
	}
	return withNote(records, buffer);
}

/** 有没有还在途、且可能改变页面内容的请求。 @param {number} tabId 标签 id */
export function isLoading(tabId) {
	const now = Date.now();
	for (const startedAt of loading.get(tabId)?.values() ?? [])
		if (now - startedAt < LOADING_MAX_MS) return true;
	return false;
}

/** 与日志缓冲区分开记：缓冲区要等存储读完，这里必须在事件到达时立刻更新。 */
function trackLoading(tabId, method, { requestId, type, request }) {
	if (method === "Network.requestWillBeSent") {
		if (
			!CONTENT_TYPES.has(type) ||
			String(request?.url).startsWith("chrome-extension://")
		)
			return;
		if (!loading.has(tabId)) loading.set(tabId, new Map());
		loading.get(tabId).set(requestId, Date.now());
	} else if (method === "Network.responseReceived") {
		const requests = loading.get(tabId);
		if (requests?.has(requestId))
			requests.set(requestId, Date.now() - LOADING_MAX_MS + BODY_MAX_MS);
	} else if (
		method === "Network.loadingFinished" ||
		method === "Network.loadingFailed"
	)
		loading.get(tabId)?.delete(requestId);
}

// 只标记本次动作开始后观察到的请求。完成时间不改变归属，重定向继承首跳。
export function markAction(tabId) {
	const buffer = buffers.get(tabId);
	if (!buffer) return;
	buffer.sinceAction = new WeakSet();
	buffer.actedAt = Date.now();
}

/** 过滤词没命中时附带的最近请求数。 */
const MAX_RECENT = 5;

/**
 * 读网络请求摘要，最早的在前。列表不带请求体、响应体与请求头，详情保留原记录。
 * @param {number} tabId 标签 id
 * @param {{ clear?: boolean, query?: string | string[], since?: "action", waitForAction?: boolean }} [options] `waitForAction` 只短暂观察本次动作发起的请求
 * @returns {Promise<{ records: object[], recent?: object[], note?: string }>} 请求与说明；`recent` 只在过滤词没命中时给出最近几条
 */
export async function listNetwork(
	tabId,
	{ clear = false, query, since, waitForAction } = {},
) {
	const buffer = await bufferOf(tabId);
	const action = buffer.sinceAction;
	if (since && !action)
		return { records: [], note: "no action observed on this tab" };
	const needles = queryNeedles(query);
	const extension = "chrome-extension://";
	const matchesUrl = (record) => {
		const url = String(record.url ?? "").toLowerCase();
		if (url.startsWith(extension))
			return needles.some((n) => n.startsWith(extension) && url.includes(n));
		return !needles.length || needles.some((n) => url.includes(n));
	};
	const inFlight = (record) => buffer.starts.has(record.id);
	// 只看已有的事件缓冲区，不重新发请求。旧请求仍可列出，但不参与等待。
	if (waitForAction === true && action && !clear) {
		for (const ms of [50, 100, 200, 400]) {
			if (buffer.offReason !== undefined) break;
			const recent = buffer.network.filter(
				(r) => action.has(r) && matchesUrl(r),
			);
			if (recent.length && !recent.some(inFlight)) break;
			await new Promise((resolve) => setTimeout(resolve, ms));
			if (buffers.get(tabId) !== buffer || buffer.sinceAction !== action)
				throw new Error(
					"page_error: network observation changed while waiting",
				);
		}
	}
	const matched = buffer.network.filter(
		(r) => (!since || action.has(r)) && matchesUrl(r),
	);
	const records = matched.map((r) => networkSummary(r, inFlight(r)));
	if (clear) {
		if (!since && needles.length === 0) {
			buffer.network.length = 0;
			// 起点时间是 network 的附属数据：请求清掉了，它也不能留着占 storage.session。
			buffer.starts.clear();
			await save(tabId, buffer);
		} else if (matched.length > 0) {
			// 带 query 时只清命中的记录，未命中的请求与起点时间都留着。
			const removed = new Set(matched);
			buffer.network = buffer.network.filter((record) => !removed.has(record));
			const keptIds = new Set(buffer.network.map((record) => record.id));
			for (const record of matched)
				if (!keptIds.has(record.id)) buffer.starts.delete(record.id);
			await save(tabId, buffer);
		}
	}
	const result = withNote(records, buffer);
	if (records.length === 0 && needles.length > 0) {
		const recent = buffer.network
			.filter(
				(r) =>
					(!since || action.has(r)) &&
					!String(r.url ?? "").startsWith(extension),
			)
			.slice(-MAX_RECENT);
		if (recent.length > 0)
			result.recent = recent.map((r) => networkSummary(r, inFlight(r)));
	}
	return result;
}

/** 列表只给摘要字段；请求体、响应体与请求头留在单条详情里。 */
function networkSummary(
	{ id, method, url, status, durationMs, redirected, failed },
	inFlight,
) {
	return {
		id,
		method,
		url,
		status,
		durationMs,
		...(redirected ? { redirected } : {}),
		...(inFlight && { pending: true }),
		...(failed === true && { failed: true }),
	};
}

/**
 * 单条请求的详情，顺带取回响应体。
 * @param {number} tabId 标签 id
 * @param {string} requestId 请求 id
 * @returns {Promise<object>} 请求记录
 */
export async function networkRequest(tabId, requestId) {
	const buffer = await bufferOf(tabId);
	const record = requestOf(buffer, requestId);
	if (record === undefined)
		throw new Error(`bad_args: no request with id ${requestId}`);

	const detail = { ...record };
	if (detail.redirected)
		return {
			...detail,
			responseBodyNote: "the response body is only available for the final hop",
		};
	try {
		const body = await sendCommand(tabId, "Network.getResponseBody", {
			requestId,
		});
		if (body?.base64Encoded === true)
			detail.responseBodyNote = "the response body is binary";
		else if (typeof body?.body === "string") {
			detail.responseBody = clipBody(body.body);
			detail.responseBodyTruncated = body.body.length > BODY_LIMIT;
		}
	} catch (error) {
		detail.responseBodyNote = `could not read the response body: ${messageOf(error)}`;
	}
	return detail;
}

function onEvent(source, method, params = {}) {
	void handleEvent(source, method, params);
}

/// 调试器事件可能在 startCapture 之前到（service worker 刚醒来），所以先按标签建缓冲区。
async function handleEvent(source, method, params) {
	const tabId = source?.tabId;
	if (!Number.isInteger(tabId)) return;
	trackLoading(tabId, method, params);
	const buffer = await bufferOf(tabId);
	if (buffer.offReason !== undefined) return;
	if (method === "Runtime.consoleAPICalled") pushConsole(buffer, params);
	else if (method === "Network.requestWillBeSent") pushRequest(buffer, params);
	else if (method === "Network.responseReceived") markStatus(buffer, params);
	else if (method === "Network.loadingFinished") finishRequest(buffer, params);
	else if (method === "Network.loadingFailed")
		finishRequest(buffer, params, true);
	else return;
	await saveSoon(tabId, buffer);
}

/** 标签关掉后它的缓冲区与存储键都不会再被读到。 */
function onTabRemoved(tabId) {
	loading.delete(tabId);
	buffers.delete(tabId);
	pending.delete(tabId);
	saves.delete(tabId);
	void chrome.storage.session.remove(KEY_PREFIX + tabId);
}

function onDetach(source, reason) {
	loading.delete(source?.tabId);
	const buffer = buffers.get(source?.tabId);
	if (buffer === undefined) return;
	buffer.attachment = undefined;
	buffer.offReason = `capture is off for this tab: ${reason}`;
}

function pushConsole(buffer, { type, args = [], timestamp }) {
	buffer.console.push({
		level: levelOf(type),
		text: args.map(textOf).join(" "),
		time: Math.round(timestamp ?? Date.now()),
	});
	if (buffer.console.length > CONSOLE_LIMIT)
		buffer.console.splice(0, buffer.console.length - CONSOLE_LIMIT);
}

function pushRequest(
	buffer,
	{ requestId, request = {}, redirectResponse, timestamp },
) {
	const previous =
		redirectResponse === undefined ? undefined : requestOf(buffer, requestId);
	if (redirectResponse !== undefined) {
		if (previous !== undefined) {
			previous.status = redirectResponse.status;
			finishRequest(buffer, { requestId, timestamp });
			// CDP 复用 requestId，留给最后一跳取响应体。
			let hop = 1;
			while (requestOf(buffer, `${requestId}:redirect:${hop}`) !== undefined)
				hop += 1;
			previous.id = `${requestId}:redirect:${hop}`;
			previous.redirected = true;
		}
	}
	const record = {
		id: requestId,
		method: request.method ?? "GET",
		url: request.url ?? "",
		status: undefined,
		durationMs: undefined,
	};
	if (typeof request.postData === "string") {
		record.requestBody = clipBody(request.postData);
		record.requestBodyTruncated = request.postData.length > BODY_LIMIT;
	}
	if (
		redirectResponse === undefined ||
		(previous && buffer.sinceAction?.has(previous))
	)
		buffer.sinceAction?.add(record);
	buffer.starts.set(requestId, timestamp);
	buffer.network.push(record);
	// 淘汰按条数走，起点时间跟着同一条记录一起丢：只清 network 会让 starts 无限长。
	const excess = buffer.network.length - NETWORK_LIMIT;
	if (excess <= 0) return;
	for (const dropped of buffer.network.splice(0, excess))
		buffer.starts.delete(dropped.id);
}

function requestOf(buffer, requestId) {
	return buffer.network.findLast((entry) => entry.id === requestId);
}

function markStatus(buffer, { requestId, response = {} }) {
	const record = requestOf(buffer, requestId);
	if (record !== undefined) record.status = response.status;
}

function finishRequest(buffer, { requestId, timestamp }, failed = false) {
	const startedAt = buffer.starts.get(requestId);
	// 耗时只算一次：起点时间用完就丢，否则每个完成的请求都在这儿留一条。
	buffer.starts.delete(requestId);
	const record = requestOf(buffer, requestId);
	if (record === undefined) return;
	if (failed) record.failed = true;
	if (Number.isFinite(startedAt) && Number.isFinite(timestamp))
		record.durationMs = Math.round((timestamp - startedAt) * 1000);
}

async function bufferOf(tabId) {
	const existing = buffers.get(tabId);
	if (existing !== undefined) return existing;
	let loading = pending.get(tabId);
	if (loading === undefined) {
		const key = KEY_PREFIX + tabId;
		loading = chrome.storage.session.get(key).then((stored) => {
			const saved = stored?.[key] ?? {};
			return {
				console: saved.console ?? [],
				network: saved.network ?? [],
				starts: new Map(Object.entries(saved.starts ?? {})),
				// attach 不跨 service worker 存活。恢复出来一律当没开域，
				// 否则 startCapture 会跳过 Runtime.enable，抓取静默停摆。
				attachment: undefined,
				offReason: saved.offReason,
				saveError: undefined,
			};
		});
		pending.set(tabId, loading);
	}
	const buffer = await loading;
	// 读的过程中标签被关掉：onTabRemoved 已经删掉 pending，别再把它缓存回来。
	if (!pending.delete(tabId)) return buffer;
	buffers.set(tabId, buffer);
	return buffer;
}

/**
 * 把缓冲区写进 storage.session。写入被拒（配额满、存储不可用）时不抛：
 * 抓取继续在内存里，读的时候把原因带出去。
 */
async function save(tabId, buffer) {
	// 标签已关：在途的写不要再把键写回去。
	if (!buffers.has(tabId)) return;
	try {
		await chrome.storage.session.set({
			[KEY_PREFIX + tabId]: {
				console: buffer.console,
				network: buffer.network,
				starts: Object.fromEntries(buffer.starts),
				offReason: buffer.offReason,
			},
		});
		buffer.saveError = undefined;
	} catch (error) {
		buffer.saveError = `the log buffer is not being saved: ${messageOf(error)}`;
	}
}

/**
 * 事件驱动的落盘：同一标签同时只写一次。写的过程中来的事件只留一个「补写」标记，
 * 一次突发因此最多写两次，而不是每个事件都序列化整份缓冲区。
 */
async function saveSoon(tabId, buffer) {
	const state = saves.get(tabId) ?? { busy: false, again: false };
	saves.set(tabId, state);
	if (state.busy) {
		state.again = true;
		return;
	}
	state.busy = true;
	try {
		do {
			state.again = false;
			await save(tabId, buffer);
		} while (state.again);
	} finally {
		state.busy = false;
		saves.delete(tabId);
	}
}

function withNote(records, buffer) {
	const notes = [buffer.offReason, buffer.saveError].filter(
		(note) => note !== undefined,
	);
	return notes.length === 0 ? { records } : { records, note: notes.join("; ") };
}

function levelOf(type) {
	if (type === "warning") return "warn";
	if (type === "error" || type === "assert") return "error";
	if (type === "debug" || type === "trace") return "debug";
	if (type === "info") return "info";
	return "log";
}

function textOf(arg) {
	if (arg?.value !== undefined) return String(arg.value);
	if (typeof arg?.description === "string") return arg.description;
	return String(arg?.type ?? "");
}

/** 按上限切请求体。说明占的字符也算在上限内，丢掉的数量与实际切掉的一致。 */
function clipBody(text) {
	if (text.length <= BODY_LIMIT) return text;
	let kept = BODY_LIMIT;
	let dropped = text.length - kept;
	// 说明里的数字位数会改变说明本身的长度，迭代到不再变为止。
	for (;;) {
		const next = BODY_LIMIT - bodyNote(dropped).length;
		const nextDropped = text.length - next;
		if (next === kept) break;
		kept = next;
		dropped = nextDropped;
	}
	return text.slice(0, kept) + bodyNote(dropped);
}

function bodyNote(dropped) {
	return `\n[truncated ${dropped} chars]`;
}

function queryNeedles(query) {
	if (typeof query === "string") {
		const value = query.trim().toLowerCase();
		return value === "" ? [] : [value];
	}
	if (!Array.isArray(query)) return [];
	return query
		.filter((value) => typeof value === "string")
		.map((value) => value.trim().toLowerCase())
		.filter((value) => value !== "");
}

function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}
