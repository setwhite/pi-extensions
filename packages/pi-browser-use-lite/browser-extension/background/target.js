/**
 * 自动化 target 归属：每个 sessionKey 一个 target 标签，台账写两处存储。
 */

import {
	entriesWithPrefix,
	readRecord,
	removeRecord,
	valuesWithPrefix,
	writeRecord,
} from "./ledger.js";
import {
	ATTACHED_WINDOW_KEY_PREFIX,
	activateTab,
	closeTab,
	forgetSessionWindow,
	newTab,
	readAttachedWindow,
	sessionWindowId,
	WINDOW_KEY_PREFIX,
	waitForTabLoad,
} from "./tabs.js";

export const TARGET_KEY_PREFIX = "target.tabId.";
export const OWNED_KEY_PREFIX = "target.owned.";

/**
 * 建一个新标签当本会话的 target，记进台账。`chrome_tab new` 走这里。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {string} [params.url] 新标签的地址
 * @param {number} [params.timeoutMs] 等加载完成的上限
 * @returns {Promise<{ id: number, active: boolean, title: string, url: string }>} 加载后的新标签
 */
export async function createTarget({ sessionKey, url, timeoutMs } = {}) {
	requireSessionKey(sessionKey);

	const attachedWindow = await readAttachedWindow(sessionKey);
	if (attachedWindow !== undefined) {
		const live = await chrome.windows.get(attachedWindow).catch(() => null);
		if (live === null)
			await removeRecord(ATTACHED_WINDOW_KEY_PREFIX + sessionKey);
	}
	const created = await newTab({ sessionKey, url });
	await writeRecord(TARGET_KEY_PREFIX + sessionKey, created.id);
	const owned = await readOwned(sessionKey);
	await writeRecord(OWNED_KEY_PREFIX + sessionKey, [...owned, created.id]);
	if (timeoutMs === undefined) return created;
	return await waitForTabLoad(created.id, timeoutMs);
}

/**
 * 当前活着的会话 target，没有就返回 undefined，不创建标签。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @returns {Promise<number | undefined>} target 标签 id
 */
export async function currentTarget({ sessionKey } = {}) {
	requireSessionKey(sessionKey);
	const tabId = await readRecord(TARGET_KEY_PREFIX + sessionKey);
	return Number.isInteger(tabId) && (await isTarget(sessionKey, tabId))
		? tabId
		: undefined;
}

/**
 * 取本会话的自动化 target。没有活着的 target 时只有 `page.navigate` 会建一个。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {string} params.action 动作名，决定能不能顺手建 target
 * @param {string} [params.url] 建新标签时的地址
 * @returns {Promise<number>} target 标签 id
 */
export async function targetFor({ sessionKey, action } = {}) {
	requireSessionKey(sessionKey);
	if (!action) throw new Error("action is required");

	const tabId = await currentTarget({ sessionKey });
	if (tabId !== undefined) return tabId;
	if (action !== "page.navigate")
		throw new Error(
			`no_target: no automation target for session ${sessionKey}`,
		);

	const created = await createTarget({ sessionKey });
	return created.id;
}

/**
 * 把本会话窗口或接管窗口里的一个新标签记为默认 target，不激活窗口。
 * 点击或按键顺带打开的新标签走这里。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {number} params.tabId 新标签 id
 * @param {number} params.openerTabId 动作开始时的目标
 */
export async function adoptTarget({ sessionKey, tabId, openerTabId } = {}) {
	requireSessionKey(sessionKey);
	requireTabId(tabId);
	requireTabId(openerTabId);
	if (!(await isTarget(sessionKey, tabId)))
		throw new Error(
			`tab_not_found: tab ${tabId} is not in session ${sessionKey}'s window or attached window`,
		);
	if ((await currentTarget({ sessionKey })) !== openerTabId)
		throw new Error("target changed while waiting for a child tab");
	await writeRecord(TARGET_KEY_PREFIX + sessionKey, tabId);
}

/**
 * 切到本会话窗口或接管窗口里的另一个标签，并把它记为默认 target。`chrome_tab switch` 走这里。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {number} params.tabId 目标标签 id
 * @returns {Promise<{ id: number, active: boolean, title: string, url: string }>} 激活后的标签
 */
export async function switchTarget({ sessionKey, tabId } = {}) {
	requireSessionKey(sessionKey);
	requireTabId(tabId);
	if (!(await isTarget(sessionKey, tabId)))
		throw new Error(
			`tab_not_found: tab ${tabId} is not in session ${sessionKey}'s window or attached window`,
		);
	const tab = await activateTab({ tabId });
	await writeRecord(TARGET_KEY_PREFIX + sessionKey, tabId);
	return tab;
}

/**
 * 关掉本会话窗口或接管窗口里本会话创建的标签，并清理它占用的 target 与 owned 台账。
 * 接管窗口里的用户标签永远不关。`chrome_tab close` 走这里。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {number} params.tabId 要关的标签 id
 * @returns {Promise<{ closed: number }>} 关掉的标签 id
 */
export async function closeSessionTab({ sessionKey, tabId } = {}) {
	requireSessionKey(sessionKey);
	requireTabId(tabId);
	if (!(await isTarget(sessionKey, tabId)))
		throw new Error(
			`tab_not_found: tab ${tabId} is not in session ${sessionKey}'s window or attached window`,
		);
	const owned = await readOwned(sessionKey);
	const tab = await chrome.tabs.get(tabId).catch(() => null);
	const attachedWindow = await readAttachedWindow(sessionKey);
	if (
		tab !== null &&
		attachedWindow !== undefined &&
		tab.windowId === attachedWindow &&
		!owned.includes(tabId)
	)
		throw new Error(
			`bad_args: cannot close user tab ${tabId} in the attached window`,
		);
	const currentTarget = await readRecord(TARGET_KEY_PREFIX + sessionKey);
	const result = await closeTab({ tabId });
	if (currentTarget === tabId)
		await removeRecord(TARGET_KEY_PREFIX + sessionKey);
	if (owned.includes(tabId)) {
		const next = owned.filter((id) => id !== tabId);
		if (next.length === 0) await removeRecord(OWNED_KEY_PREFIX + sessionKey);
		else await writeRecord(OWNED_KEY_PREFIX + sessionKey, next);
	}
	return result;
}

/**
 * 会话结束：清掉本会话的台账。`closeOwnTabs` 为真时连本会话创建的标签一起关。
 * 接管的用户窗口只释放状态，里面的用户标签永远不关。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {boolean} params.closeOwnTabs 关不关本会话创建的标签，来自配置 policy.closeOwnTabsOnExit
 * @returns {Promise<{ closed: number[], releasedWindow?: number }>} 这次关掉的标签 id 与被释放的接管窗口 id
 */
export async function cleanupAutomation({ sessionKey, closeOwnTabs } = {}) {
	requireSessionKey(sessionKey);
	if (typeof closeOwnTabs !== "boolean")
		throw new Error("closeOwnTabs is required");

	const attachedWindow = await readAttachedWindow(sessionKey);
	const closed = [];
	if (closeOwnTabs) {
		for (const tabId of await readOwned(sessionKey)) {
			if (await isTarget(sessionKey, tabId)) closed.push(tabId);
		}
	}
	if (closed.length > 0) await chrome.tabs.remove(closed);

	await removeRecord(TARGET_KEY_PREFIX + sessionKey);
	await removeRecord(OWNED_KEY_PREFIX + sessionKey);
	await removeRecord(ATTACHED_WINDOW_KEY_PREFIX + sessionKey);
	await forgetSessionWindow(sessionKey);
	return attachedWindow === undefined
		? { closed }
		: { closed, releasedWindow: attachedWindow };
}

/**
 * 用户明确接管的候选窗口：含 HTTP(S) 标签的其他窗口，
 * 排除本会话窗口、任何会话的自动化窗口、已接管窗口，以及含其他会话控制标签的窗口。
 * 结果只供 /chrome attach 的选择对话框使用，不会进入模型工具结果。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @returns {Promise<Array<{ id: number, title: string, url: string, httpTabs: number }>>}
 */
export async function attachCandidates({ sessionKey } = {}) {
	requireSessionKey(sessionKey);
	const controlled = await controlledWindowIds();
	const tracked = await trackedTabIds();
	const tabs = await chrome.tabs.query({});
	const excluded = new Set(controlled);
	for (const tab of tabs)
		if (
			Number.isInteger(tab.windowId) &&
			Number.isInteger(tab.id) &&
			tracked.has(tab.id)
		)
			excluded.add(tab.windowId);
	const byWindow = new Map();
	for (const tab of tabs) {
		if (!Number.isInteger(tab.id) || !Number.isInteger(tab.windowId)) continue;
		if (excluded.has(tab.windowId) || !isHttpUrl(tab.url)) continue;
		const list = byWindow.get(tab.windowId) ?? [];
		list.push(tab);
		byWindow.set(tab.windowId, list);
	}
	return [...byWindow.entries()].map(([id, list]) => {
		const target = defaultTargetOf(list);
		return {
			id,
			title: target.title ?? "",
			url: target.url ?? "",
			httpTabs: list.length,
		};
	});
}

/**
 * 记下用户确认接管的窗口，并把窗口里当前活动的 HTTP(S) 标签设为本会话 target。
 * 只接受仍然存在且选中的标签地址未变的窗口；不会把用户标签加入 owned 台账。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {number} params.windowId 用户选择的窗口 id
 * @param {string} params.expectedUrl 确认对话框里展示过的地址
 * @returns {Promise<{ windowId: number, tab: { id: number, active: boolean, title: string, url: string }, httpTabs: number, replaced?: number }>}
 */
export async function attachUserWindow({
	sessionKey,
	windowId,
	expectedUrl,
} = {}) {
	requireSessionKey(sessionKey);
	requireWindowId(windowId);
	if (typeof expectedUrl !== "string")
		throw new Error("bad_args: expectedUrl is required");
	const opened = await chrome.windows.get(windowId).catch(() => null);
	if (opened === null)
		throw new Error(`tab_not_found: window ${windowId} is no longer open`);
	const ownWindow = await sessionWindowId(sessionKey);
	if (ownWindow !== undefined && windowId === ownWindow)
		throw new Error(
			"bad_args: pick a window outside this session's automation window",
		);
	const previous = await readAttachedWindow(sessionKey);
	if ((await controlledWindowIds()).has(windowId) && previous !== windowId)
		throw new Error(
			`bad_args: window ${windowId} is already controlled by a session`,
		);
	const tabs = await chrome.tabs.query({ windowId });
	if (previous !== windowId) {
		const tracked = await trackedTabIds();
		if (tabs.some((tab) => Number.isInteger(tab.id) && tracked.has(tab.id)))
			throw new Error(
				`bad_args: window ${windowId} contains a tab already controlled by a session`,
			);
	}
	const httpTabs = tabs.filter(
		(tab) => Number.isInteger(tab.id) && isHttpUrl(tab.url),
	);
	if (httpTabs.length === 0)
		throw new Error("bad_args: window has no http(s) tabs to attach");
	const target = defaultTargetOf(httpTabs);
	if (target.url !== expectedUrl)
		throw new Error(
			"bad_args: the selected window changed before attach; run /chrome attach again",
		);

	await writeRecord(ATTACHED_WINDOW_KEY_PREFIX + sessionKey, { windowId });
	await writeRecord(TARGET_KEY_PREFIX + sessionKey, target.id);
	return {
		windowId,
		tab: formatTab(target),
		httpTabs: httpTabs.length,
		...(previous !== undefined && previous !== windowId
			? { replaced: previous }
			: {}),
	};
}

/**
 * 用户关掉窗口后清掉对应的接管记录；target 若指向已失效的标签也一并清掉。
 * @param {number} windowId 被关掉的窗口 id
 */
export async function forgetClosedWindow(windowId) {
	if (!Number.isInteger(windowId)) return;
	for (const [key, record] of await entriesWithPrefix(
		ATTACHED_WINDOW_KEY_PREFIX,
	)) {
		if (record?.windowId !== windowId) continue;
		const sessionKey = key.slice(ATTACHED_WINDOW_KEY_PREFIX.length);
		await removeRecord(key);
		const targetTab = await readRecord(TARGET_KEY_PREFIX + sessionKey);
		if (Number.isInteger(targetTab) && !(await isTarget(sessionKey, targetTab)))
			await removeRecord(TARGET_KEY_PREFIX + sessionKey);
	}
}

/** 标签还在，且在本会话窗口或本会话接管的窗口里。 */
async function isTarget(sessionKey, tabId) {
	if (!Number.isInteger(tabId)) return false;
	const tab = await chrome.tabs.get(tabId).catch(() => null);
	if (tab === null) return false;
	const attachedWindow = await readAttachedWindow(sessionKey);
	if (attachedWindow !== undefined && tab.windowId === attachedWindow)
		return true;
	const windowId = await sessionWindowId(sessionKey);
	return windowId !== undefined && tab.windowId === windowId;
}

/** 台账里所有会话正在控制的窗口 id：自动化窗口与接管窗口都算。 */
async function controlledWindowIds() {
	const ids = new Set();
	for (const value of await valuesWithPrefix(WINDOW_KEY_PREFIX))
		if (Number.isInteger(value)) ids.add(value);
	for (const record of await valuesWithPrefix(ATTACHED_WINDOW_KEY_PREFIX))
		if (Number.isInteger(record?.windowId)) ids.add(record.windowId);
	return ids;
}

/**
 * 台账里所有会话的 target 标签 id。日志抓取只跟这些标签；
 * 候选窗口也排除含这些标签的窗口，避免两个会话控制同一个窗口。
 * @returns {Promise<Set<number>>} 标签 id
 */
export async function trackedTabIds() {
	const ids = new Set();
	for (const value of await valuesWithPrefix(TARGET_KEY_PREFIX))
		if (Number.isInteger(value)) ids.add(value);
	return ids;
}

/** 标签是否仍被某个会话控制：是 target，或在任何会话的自动化窗口或接管窗口里。 */
export async function isTabControlled(tabId) {
	if (!Number.isInteger(tabId)) return false;
	if ((await trackedTabIds()).has(tabId)) return true;
	const tab = await chrome.tabs.get(tabId).catch(() => null);
	if (tab === null) return false;
	return (await controlledWindowIds()).has(tab.windowId);
}

function isHttpUrl(url) {
	return typeof url === "string" && /^https?:\/\//i.test(url);
}

/** 接管窗口默认操作当前活动的 HTTP(S) 标签；活动标签不是网页时取第一个。 */
function defaultTargetOf(tabs) {
	return tabs.find((tab) => tab.active) ?? tabs[0];
}

function formatTab(tab) {
	return {
		id: tab.id,
		active: Boolean(tab.active),
		title: tab.title ?? "",
		url: tab.url ?? "",
	};
}

function requireWindowId(windowId) {
	if (!Number.isInteger(windowId))
		throw new Error(`bad_args: windowId must be an integer, got ${windowId}`);
	return windowId;
}

function requireSessionKey(sessionKey) {
	if (!sessionKey) throw new Error("sessionKey is required");
}

function requireTabId(tabId) {
	if (!Number.isInteger(tabId))
		throw new Error(`bad_args: tabId must be an integer, got ${tabId}`);
	return tabId;
}

async function readOwned(sessionKey) {
	const stored = await readRecord(OWNED_KEY_PREFIX + sessionKey);
	return Array.isArray(stored) ? stored : [];
}
