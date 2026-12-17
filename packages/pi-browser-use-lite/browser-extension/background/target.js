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
	activateTab,
	closeTab,
	forgetSessionWindow,
	newTab,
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
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {boolean} params.closeOwnTabs 关不关本会话创建的标签，来自配置 policy.closeOwnTabsOnExit
 * @returns {Promise<{ closed: number[] }>} 这次关掉的标签 id
 */
export async function cleanupAutomation({ sessionKey, closeOwnTabs } = {}) {
	requireSessionKey(sessionKey);
	if (typeof closeOwnTabs !== "boolean")
		throw new Error("closeOwnTabs is required");

	const closed = [];
	if (closeOwnTabs) {
		for (const tabId of await readOwned(sessionKey)) {
			if (await isTarget(sessionKey, tabId)) closed.push(tabId);
		}
	}
	if (closed.length > 0) await chrome.tabs.remove(closed);

	await removeRecord(TARGET_KEY_PREFIX + sessionKey);
	await removeRecord(OWNED_KEY_PREFIX + sessionKey);
	await forgetSessionWindow(sessionKey);
	return { closed };
}

/** 标签还在，且仍在本会话的窗口里。 */
async function isTarget(sessionKey, tabId) {
	if (!Number.isInteger(tabId)) return false;
	const windowId = await sessionWindowId(sessionKey);
	if (windowId === undefined) return false;
	const tab = await chrome.tabs.get(tabId).catch(() => null);
	return tab !== null && tab.windowId === windowId;
}

/**
 * 台账里所有会话的 target 标签 id。日志抓取只挂这些标签，不动用户自己的标签。
 * @returns {Promise<Set<number>>} 标签 id
 */
export async function trackedTabIds() {
	const values = await valuesWithPrefix(TARGET_KEY_PREFIX);
	return new Set(values.filter((value) => Number.isInteger(value)));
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
