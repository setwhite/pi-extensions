import { isAttached, sendCommand } from "./input/debugger.js";
import { readRecord, removeRecord, writeRecord } from "./ledger.js";

/** 台账里存会话窗口 id 的键前缀，后面接 sessionKey。 */
export const WINDOW_KEY_PREFIX = "tabs.windowId.";
/** 台账里存本会话接管用户窗口的键前缀，值是 { windowId }。 */
export const ATTACHED_WINDOW_KEY_PREFIX = "target.attachedWindow.";

/**
 * 列出本会话窗口与接管窗口里的标签。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @returns {Promise<Array<{ id: number, active: boolean, title: string, url: string }>>}
 */
export async function listTabs({ sessionKey } = {}) {
	requireSessionKey(sessionKey);
	const tabs = [];
	const seen = new Set();
	const addWindow = async (windowId) => {
		if (windowId === undefined) return;
		for (const tab of await chrome.tabs.query({ windowId })) {
			if (seen.has(tab.id)) continue;
			seen.add(tab.id);
			tabs.push(tab);
		}
	};
	await addWindow(await sessionWindowId(sessionKey));
	const attachedWindow = await readAttachedWindow(sessionKey);
	if (attachedWindow !== undefined) await addWindow(attachedWindow);
	return tabs.map(formatTab);
}

/**
 * 在本会话窗口里建一个标签。窗口不在时先建窗口，顺手用它带的那个标签，不留空标签。
 * @param {object} params
 * @param {string} params.sessionKey 会话标识
 * @param {string} [params.url] 要打开的地址，缺省 about:blank
 * @param {number} [params.timeoutMs] 等加载完成的上限，缺省只取当前标签
 * @returns {Promise<{ id: number, active: boolean, title: string, url: string }>}
 */
export async function newTab({ sessionKey, url, timeoutMs } = {}) {
	requireSessionKey(sessionKey);
	const windowId = await liveWindowId(sessionKey);
	if (windowId !== undefined) {
		// 新标签在自己的窗口里就是活动标签。激活标签不改变窗口焦点，不会打扰用户。
		const tab = await chrome.tabs.create({
			windowId,
			url: url ?? "about:blank",
			active: true,
		});
		return formatTab(await loadedTab(tab.id, timeoutMs));
	}
	// 建窗口不给 url：Vivaldi 的 chrome.windows.create({ url }) 承诺不 resolve，命令会挂到服务工作进程被回收。
	const opened = await chrome.windows.create({ focused: false });
	await writeRecord(WINDOW_KEY_PREFIX + sessionKey, opened.id);
	const tab =
		firstTabOf(opened) ?? (await chrome.tabs.query({ windowId: opened.id }))[0];
	if (url !== undefined) await chrome.tabs.update(tab.id, { url });
	return formatTab(await loadedTab(tab.id, timeoutMs));
}

/**
 * 只激活标签，不把所在窗口带到前台。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @returns {Promise<{ id: number, active: boolean, title: string, url: string }>}
 */
export async function activateTab({ tabId } = {}) {
	const tab = await chrome.tabs.update(tabId, { active: true });
	return formatTab(tab);
}

/**
 * 导航到地址并等加载完成。带 initScript 时在导航前注册、完成后移除，
 * 脚本只在本次导航的文档开始前执行一次。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @param {string} params.url 要打开的地址
 * @param {string} [params.initScript] 文档开始前执行的脚本
 * @param {number} params.timeoutMs 等待上限，来自配置 timing.navigateTimeoutMs
 * @returns {Promise<{ id: number, active: boolean, title: string, url: string }>}
 */
export async function navigateTab({ tabId, url, initScript, timeoutMs } = {}) {
	if (timeoutMs === undefined)
		throw new Error("bad_args: timeoutMs is required");
	let identifier;
	if (initScript) {
		const added = await sendCommand(
			tabId,
			"Page.addScriptToEvaluateOnNewDocument",
			{ source: initScript },
		);
		identifier = added?.identifier;
	}
	const load = waitForLoad(tabId, timeoutMs);
	try {
		await chrome.tabs.update(tabId, { url });
		await load.promise;
	} catch (error) {
		// 更新失败时没人再等加载，取消等待，别让超时变成未处理的 rejection。
		load.cancel();
		if (!isLoadTimeout(error)) throw error;
		return await loadingTab(tabId);
	} finally {
		if (identifier !== undefined) await removeInitScript(tabId, identifier);
	}
	return formatTab(await chrome.tabs.get(tabId));
}

/**
 * 摘掉本次导航的 init script。调试器已经被摘掉时不再发：
 * 那条命令只会以 Detached 失败，把导航真正的失败原因盖掉。
 */
async function removeInitScript(tabId, identifier) {
	if (!isAttached(tabId)) return;
	try {
		await sendCommand(tabId, "Page.removeScriptToEvaluateOnNewDocument", {
			identifier,
		});
	} catch {
		// 收尾失败不改变这次导航的结论：脚本跟着文档一起走，不会留在下一个页面上。
	}
}

/** 不指定 timeoutMs 时只读当前标签；指定时等加载完成。 */
async function loadedTab(tabId, timeoutMs) {
	if (timeoutMs === undefined) return await chrome.tabs.get(tabId);
	return await waitForTabLoad(tabId, timeoutMs);
}

/**
 * 等标签加载完成。先挂监听再查状态，已经 complete 就直接返回。
 * @param {number} tabId 标签 id
 * @param {number} timeoutMs 等待上限
 * @returns {Promise<{ id: number, active: boolean, title: string, url: string }>}
 */
export async function waitForTabLoad(tabId, timeoutMs) {
	if (!Number.isInteger(tabId))
		throw new Error("bad_args: tabId must be an integer");
	if (!Number.isInteger(timeoutMs) || timeoutMs <= 0)
		throw new Error("bad_args: timeoutMs must be a positive integer");
	const load = waitForLoad(tabId, timeoutMs);
	try {
		const current = await chrome.tabs.get(tabId);
		if (current.status === "complete") {
			load.cancel();
			return formatTab(current);
		}
		await load.promise;
		return formatTab(await chrome.tabs.get(tabId));
	} catch (error) {
		load.cancel();
		throw error;
	}
}

/** 页面慢，不等于打不开。正文多半已经在了，标记 `loading` 交给调用方读。 */
export async function openedTab(tabId, timeoutMs) {
	try {
		return await waitForTabLoad(tabId, timeoutMs);
	} catch (error) {
		if (!isLoadTimeout(error)) throw error;
		return await loadingTab(tabId);
	}
}

/** 连地址都没提交时没有内容可读，仍按超时报错。 */
async function loadingTab(tabId) {
	const tab = await chrome.tabs.get(tabId);
	if (!/^https?:/.test(tab.url ?? ""))
		throw new Error(`timeout: tab ${tabId} did not start loading`);
	return { ...formatTab(tab), loading: true };
}

function isLoadTimeout(error) {
	return /^timeout: tab .* did not finish loading/.test(error?.message ?? "");
}

/** 等标签加载完成。监听先挂上再导航，避免错过 complete。cancel 可重复调用。 */
function waitForLoad(tabId, timeoutMs) {
	let cancel;
	const promise = new Promise((resolve, reject) => {
		const listener = (updatedTabId, changeInfo) => {
			if (updatedTabId !== tabId || changeInfo.status !== "complete") return;
			cancel();
			resolve();
		};
		const timer = setTimeout(() => {
			cancel();
			reject(
				new Error(
					`timeout: tab ${tabId} did not finish loading within ${timeoutMs}ms`,
				),
			);
		}, timeoutMs);
		cancel = () => {
			clearTimeout(timer);
			chrome.tabs.onUpdated.removeListener(listener);
		};
		chrome.tabs.onUpdated.addListener(listener);
	});
	return { promise, cancel };
}

/**
 * 关闭标签。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @returns {Promise<{ closed: number }>}
 */
export async function closeTab({ tabId } = {}) {
	await chrome.tabs.remove(tabId);
	return { closed: tabId };
}

/**
 * 本会话的窗口 id。没有就返回 undefined，不建窗口。
 * @param {string} sessionKey 会话标识
 * @returns {Promise<number | undefined>}
 */
export async function sessionWindowId(sessionKey) {
	requireSessionKey(sessionKey);
	const windowId = await readRecord(WINDOW_KEY_PREFIX + sessionKey);
	return typeof windowId === "number" ? windowId : undefined;
}

/**
 * 会话结束：清窗口台账。窗口里没标签时浏览器自己会关掉它；还有标签就留着。
 * @param {string} sessionKey 会话标识
 */
export async function forgetSessionWindow(sessionKey) {
	requireSessionKey(sessionKey);
	await removeRecord(WINDOW_KEY_PREFIX + sessionKey);
}

/**
 * 本会话接管的用户窗口 id。不是合法的整数记录就当作没有。
 * @param {string} sessionKey 会话标识
 * @returns {Promise<number | undefined>}
 */
export async function readAttachedWindow(sessionKey) {
	const stored = await readRecord(ATTACHED_WINDOW_KEY_PREFIX + sessionKey);
	return Number.isInteger(stored?.windowId) ? stored.windowId : undefined;
}

/** 台账里的窗口还在不在。被用户关掉时返回 undefined，下次新建重来。 */
async function liveWindowId(sessionKey) {
	const windowId = await sessionWindowId(sessionKey);
	if (windowId === undefined) return undefined;
	const opened = await chrome.windows.get(windowId).catch(() => null);
	return opened === null ? undefined : windowId;
}

function firstTabOf(opened) {
	const tabs = Array.isArray(opened?.tabs) ? opened.tabs : [];
	return tabs[0];
}

function requireSessionKey(sessionKey) {
	if (!sessionKey) throw new Error("sessionKey is required");
}

function formatTab(tab) {
	return {
		id: tab.id,
		active: Boolean(tab.active),
		title: tab.title ?? "",
		url: tab.url ?? "",
	};
}
