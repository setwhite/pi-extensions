/**
 * 自动化 target 归属：每个 sessionKey 一个 target 标签，台账写两处存储。
 */

import {
	readRecord,
	removeRecord,
	valuesWithPrefix,
	writeRecord,
} from "./ledger.js";
import {
	ATTACHED_KEY_PREFIX,
	activateTab,
	closeTab,
	forgetSessionWindow,
	newTab,
	readAttachedTab,
	sessionWindowId,
} from "./tabs.js";

export const TARGET_KEY_PREFIX = "target.tabId.";
export const OWNED_KEY_PREFIX = "target.owned.";

/**
 * 建一个新标签当本会话的 target，记进台账。`chrome_tab new` 走这里。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {string} [params.url] 新标签的地址
 * @returns {Promise<number>} 新 target 的标签 id
 */
export async function createTarget({ sessionKey, url } = {}) {
	requireSessionKey(sessionKey);

	const attached = await readAttachedTab(sessionKey);
	if (attached !== undefined) {
		const live = await chrome.tabs.get(attached).catch(() => null);
		if (live === null) await removeRecord(ATTACHED_KEY_PREFIX + sessionKey);
	}
	const tab = await newTab({ sessionKey, url });
	await writeRecord(TARGET_KEY_PREFIX + sessionKey, tab.id);
	const owned = await readOwned(sessionKey);
	await writeRecord(OWNED_KEY_PREFIX + sessionKey, [...owned, tab.id]);
	return tab.id;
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

	const tabId = await readRecord(TARGET_KEY_PREFIX + sessionKey);
	if (await isTarget(sessionKey, tabId)) return tabId;
	if (action !== "page.navigate")
		throw new Error(
			`no_target: no automation target for session ${sessionKey}`,
		);

	return createTarget({ sessionKey });
}

/**
 * 切到本会话窗口里的另一个标签，并把它记为默认 target。`chrome_tab switch` 走这里。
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
			`tab_not_found: tab ${tabId} is not in session ${sessionKey}'s window`,
		);
	const tab = await activateTab({ tabId });
	await writeRecord(TARGET_KEY_PREFIX + sessionKey, tabId);
	return tab;
}

/**
 * 关掉本会话窗口里的标签，并清理它占用的 target 与 owned 台账。`chrome_tab close` 走这里。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {number} params.tabId 要关的标签 id
 * @returns {Promise<{ closed: number }>} 关掉的标签 id
 */
export async function closeSessionTab({ sessionKey, tabId } = {}) {
	requireSessionKey(sessionKey);
	requireTabId(tabId);
	if ((await readAttachedTab(sessionKey)) === tabId)
		throw new Error(
			`bad_args: cannot close attached user tab ${tabId}; run /chrome detach first`,
		);
	if (!(await isTarget(sessionKey, tabId)))
		throw new Error(
			`tab_not_found: tab ${tabId} is not in session ${sessionKey}'s window`,
		);
	const currentTarget = await readRecord(TARGET_KEY_PREFIX + sessionKey);
	const result = await closeTab({ tabId });
	if (currentTarget === tabId)
		await removeRecord(TARGET_KEY_PREFIX + sessionKey);
	const owned = await readOwned(sessionKey);
	if (owned.includes(tabId)) {
		const next = owned.filter((id) => id !== tabId);
		if (next.length === 0) await removeRecord(OWNED_KEY_PREFIX + sessionKey);
		else await writeRecord(OWNED_KEY_PREFIX + sessionKey, next);
	}
	return result;
}

/**
 * 会话结束：清掉本会话的台账。`closeOwnTabs` 为真时连本会话创建的标签一起关。
 * 用户明确接管的标签只释放状态，永远不关。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {boolean} params.closeOwnTabs 关不关本会话创建的标签，来自配置 policy.closeOwnTabsOnExit
 * @returns {Promise<{ closed: number[], released?: number }>} 这次关掉的标签 id 与被释放的接管标签 id
 */
export async function cleanupAutomation({ sessionKey, closeOwnTabs } = {}) {
	requireSessionKey(sessionKey);
	if (typeof closeOwnTabs !== "boolean")
		throw new Error("closeOwnTabs is required");

	const attached = await readAttachedTab(sessionKey);
	const closed = [];
	if (closeOwnTabs) {
		for (const tabId of await readOwned(sessionKey)) {
			if (tabId === attached) continue;
			if (await isTarget(sessionKey, tabId)) closed.push(tabId);
		}
	}
	if (closed.length > 0) await chrome.tabs.remove(closed);

	await removeRecord(TARGET_KEY_PREFIX + sessionKey);
	await removeRecord(OWNED_KEY_PREFIX + sessionKey);
	await removeRecord(ATTACHED_KEY_PREFIX + sessionKey);
	await forgetSessionWindow(sessionKey);
	return attached === undefined ? { closed } : { closed, released: attached };
}

/**
 * 用户明确接管的候选标签：其他窗口里的 HTTP(S) 页面，排除本会话窗口与任何会话的 target。
 * 结果只供 /chrome attach 的选择对话框使用，不会进入模型工具结果。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @returns {Promise<Array<{ id: number, title: string, url: string }>>}
 */
export async function attachCandidates({ sessionKey } = {}) {
	requireSessionKey(sessionKey);
	const windowId = await sessionWindowId(sessionKey);
	const tracked = await trackedTabIds();
	const tabs = await chrome.tabs.query({});
	return tabs
		.filter(
			(tab) =>
				Number.isInteger(tab.id) &&
				!tracked.has(tab.id) &&
				(windowId === undefined || tab.windowId !== windowId) &&
				isHttpUrl(tab.url),
		)
		.map((tab) => ({
			id: tab.id,
			title: tab.title ?? "",
			url: tab.url ?? "",
		}));
}

/**
 * 记下用户确认接管的标签，并把它设为本会话 target。
 * 只接受仍然存在且地址未变的 HTTP(S) 页面；不会把标签加入 owned 台账。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {number} params.tabId 用户选择的标签 id
 * @param {string} params.expectedUrl 确认对话框里展示过的地址
 * @returns {Promise<{ tab: { id: number, active: boolean, title: string, url: string }, replaced?: number }>}
 */
export async function attachUserTab({ sessionKey, tabId, expectedUrl } = {}) {
	requireSessionKey(sessionKey);
	requireTabId(tabId);
	if (typeof expectedUrl !== "string")
		throw new Error("bad_args: expectedUrl is required");
	const tab = await chrome.tabs.get(tabId).catch(() => null);
	if (tab === null)
		throw new Error(`tab_not_found: tab ${tabId} is no longer open`);
	if (!isHttpUrl(tab.url))
		throw new Error("bad_args: only http(s) tabs can be attached");
	if (tab.url !== expectedUrl)
		throw new Error(
			"bad_args: the selected tab changed before attach; run /chrome attach again",
		);
	const windowId = await sessionWindowId(sessionKey);
	if (windowId !== undefined && tab.windowId === windowId)
		throw new Error(
			"bad_args: pick a tab outside this session's automation window",
		);
	const previous = await readAttachedTab(sessionKey);
	if ((await trackedTabIds()).has(tabId) && previous !== tabId)
		throw new Error(
			`bad_args: tab ${tabId} is already controlled by a session`,
		);

	await writeRecord(ATTACHED_KEY_PREFIX + sessionKey, { tabId });
	await writeRecord(TARGET_KEY_PREFIX + sessionKey, tabId);
	return {
		tab: {
			id: tab.id,
			active: Boolean(tab.active),
			title: tab.title ?? "",
			url: tab.url ?? "",
		},
		...(previous !== undefined && previous !== tabId
			? { replaced: previous }
			: {}),
	};
}

/**
 * 释放本会话对用户标签的接管。只清台账，不关标签；target 指向它时一并清掉。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @returns {Promise<{ tabId?: number }>} 被释放的标签 id
 */
export async function detachUserTab({ sessionKey } = {}) {
	requireSessionKey(sessionKey);
	const attached = await readAttachedTab(sessionKey);
	if (attached === undefined) return {};
	await removeRecord(ATTACHED_KEY_PREFIX + sessionKey);
	const current = await readRecord(TARGET_KEY_PREFIX + sessionKey);
	if (current === attached) await removeRecord(TARGET_KEY_PREFIX + sessionKey);
	return { tabId: attached };
}

/** 标签还在，且仍在本会话的窗口里，或在本会话显式接管的台账里。 */
async function isTarget(sessionKey, tabId) {
	if (!Number.isInteger(tabId)) return false;
	const tab = await chrome.tabs.get(tabId).catch(() => null);
	if (tab === null) return false;
	if ((await readAttachedTab(sessionKey)) === tabId) return true;
	const windowId = await sessionWindowId(sessionKey);
	return windowId !== undefined && tab.windowId === windowId;
}

/**
 * 台账里所有会话正在控制的标签 id：target 与显式接管的用户标签都算。
 * 日志抓取只挂这些标签；候选也会排除它们，避免两个会话控制同一个用户标签。
 * @returns {Promise<Set<number>>} 标签 id
 */
export async function trackedTabIds() {
	const ids = new Set();
	for (const value of await valuesWithPrefix(TARGET_KEY_PREFIX))
		if (Number.isInteger(value)) ids.add(value);
	for (const record of await valuesWithPrefix(ATTACHED_KEY_PREFIX))
		if (Number.isInteger(record?.tabId)) ids.add(record.tabId);
	return ids;
}

function isHttpUrl(url) {
	return typeof url === "string" && /^https?:\/\//i.test(url);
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
