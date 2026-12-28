/**
 * 动作路由表：动作名 → 处理函数。键与 src/protocol 的 `ACTION_NAMES` 一致。
 *
 * 用 Map 而不是对象：动作名来自命令，对象查表会命中原型链上的名字（`toString` 等）。
 * target 解析在 dispatch 里统一做一步，不散进每个处理函数。
 */

import {
	listConsole,
	listNetwork,
	markAction,
	networkRequest,
	releaseWindowCapture,
	resetWindowCapture,
	startCapture,
} from "./capture.js";
import { answerDialog, assertNoDialog, untilDialog } from "./dialog.js";
import { takeDownloads } from "./downloads.js";
import { sendCommand } from "./input/debugger.js";
import { press, requireKey, type as typeText } from "./input/keyboard.js";
import { click, drag, hover, scroll } from "./input/pointer.js";
import { upload } from "./input/upload.js";
import { evaluatePage } from "./page/evaluate.js";
import { screenshotPage } from "./page/screenshot.js";
import { settle } from "./page/settle.js";
import {
	changesSince,
	chooseOption,
	collectPage,
	elementAt,
	markBaseline,
	snapshotFromPayload,
	snapshotPage,
} from "./page/snapshot.js";
import { waitFor } from "./page/waitFor.js";
import { listTabs, navigateTab, travelTab, waitForTabLoad } from "./tabs.js";
import {
	adoptTarget,
	attachCandidates,
	attachUserWindow,
	cleanupAutomation,
	closeSessionTab,
	createTarget,
	currentTarget,
	switchTarget,
	targetFor,
} from "./target.js";

/** 需要一个标签 id 的动作。其余动作自己从 params 取会话信息。 */
const TAB_ACTIONS = new Set([
	"page.navigate",
	"page.history",
	"page.dialog",
	"page.snapshot",
	"page.inspect",
	"page.evaluate",
	"page.click",
	"page.hover",
	"page.drag",
	"page.upload",
	"page.type",
	"page.key",
	"page.scroll",
	"page.screenshot",
	"page.waitFor",
	"page.console.list",
	"page.network.list",
	"page.network.get",
	"cdp.call",
]);

/**
 * 页面已经不在了的几种报法：导航换掉执行上下文、标签被关掉、调试器被收回。
 * 动作本身已经成功，只差拍不到「动作之后」的快照。
 */
const PAGE_GONE =
	/Execution context was destroyed|Cannot access contents of|No tab with id|Target closed|Frame .* was removed|was closed|Detached|not attached/i;

/** 新页面的安静期。外壳先出、脚本随后才发请求，所以比动作后更长。 */
const ARRIVAL_QUIET_MS = 400;

/** 可能顺带开新标签的动作：点链接、回车提交都可能走 `target=_blank`，这时目标标签的 URL 不变。 */
const OPENING_ACTIONS = new Set(["page.click", "page.type", "page.key"]);

/**
 * 结果要带变更量的动作。悬停不在里面：鼠标经过不改 DOM，拍两次快照只会白花时间。
 * navigate 也不在：跨文档的基线与新页面不可比，导航后要变更量就传 see。
 */
const CHANGED_ACTIONS = new Set([
	"page.click",
	"page.type",
	"page.key",
	"page.drag",
	"page.upload",
	"page.scroll",
]);

export const routes = new Map([
	[
		"tab.version",
		() => ({ extensionVersion: chrome.runtime.getManifest().version }),
	],
	[
		"tab.list",
		async ({ sessionKey } = {}) => ({
			tabs: await listTabs({ sessionKey }),
			targetId: (await currentTarget({ sessionKey })) ?? null,
		}),
	],
	[
		"tab.new",
		async ({ sessionKey, url, timeoutMs } = {}) => {
			const tab = await createTarget({ sessionKey });
			if (!url) return tab;
			await startCapture(tab.id);
			const opened = await untilDialog(
				tab.id,
				navigateTab({ tabId: tab.id, url, timeoutMs }),
			);
			return opened.dialog ? { ...tab, ...opened } : opened;
		},
	],
	[
		"tab.activate",
		({ sessionKey, tabId } = {}) => switchTarget({ sessionKey, tabId }),
	],
	[
		"tab.close",
		({ sessionKey, tabId } = {}) => closeSessionTab({ sessionKey, tabId }),
	],
	[
		"window.candidates",
		async ({ sessionKey } = {}) => ({
			windows: await attachCandidates({ sessionKey }),
		}),
	],
	[
		"window.attach",
		async ({ sessionKey, windowId, expectedUrl } = {}) => {
			const { replaced, ...attached } = await attachUserWindow({
				sessionKey,
				windowId,
				expectedUrl,
			});
			if (replaced !== undefined) await releaseWindowCapture(replaced);
			await resetWindowCapture(windowId);
			return attached;
		},
	],
	[
		"page.navigate",
		({ tabId, url, timeoutMs } = {}) => navigateTab({ tabId, url, timeoutMs }),
	],
	[
		"page.snapshot",
		async ({ sessionKey: _sessionKey, settleMs, ...params } = {}) => {
			if (settleMs)
				await settle(params.tabId, {
					timeoutMs: settleMs,
					quietMs: ARRIVAL_QUIET_MS,
				});
			return await snapshotPage(params);
		},
	],
	[
		"page.inspect",
		({ tabId, ref, selector } = {}) => elementAt(tabId, { ref, selector }),
	],
	[
		"page.evaluate",
		({ tabId, js, timeoutMs } = {}) => evaluatePage({ tabId, js, timeoutMs }),
	],
	[
		"page.history",
		({ tabId, to, timeoutMs } = {}) => travelTab({ tabId, to, timeoutMs }),
	],
	["page.dialog", ({ tabId, answer } = {}) => answerDialog(tabId, answer)],
	["page.click", async (params) => click(await clickable(params))],
	["page.hover", async (params) => hover(await atPoint(params))],
	[
		"page.drag",
		async ({ tabId, from, to, steps } = {}) =>
			drag({
				tabId,
				from: await locator(tabId, from),
				to: await locator(tabId, to),
				steps,
			}),
	],
	[
		"page.upload",
		({ tabId, paths, timeoutMs, ref, selector } = {}) =>
			upload({ tabId, paths, timeoutMs, ref, selector }),
	],
	[
		"page.type",
		async ({ tabId, text, replace, per_char, key, ...target } = {}) => {
			if (key !== undefined) requireKey(key);
			if (target.ref !== undefined || target.selector !== undefined) {
				const chosen = await choose(tabId, { ...target, text });
				if (chosen) {
					if (key !== undefined) await press({ tabId, key });
					return chosen;
				}
			}
			const located =
				target.ref !== undefined ||
				target.selector !== undefined ||
				target.x !== undefined ||
				target.y !== undefined
					? await locator(tabId, target)
					: {};
			const typed = await typeText({
				tabId,
				text,
				replace,
				perCharacter: per_char,
				...located,
			});
			if (key === undefined) return typed;
			await press({ tabId, key });
			return typed;
		},
	],
	[
		"page.key",
		async ({ tabId, key, ...target } = {}) => {
			const located =
				target.ref !== undefined ||
				target.selector !== undefined ||
				target.x !== undefined ||
				target.y !== undefined
					? await locator(tabId, target)
					: {};
			return await press({ tabId, key, ...located });
		},
	],
	[
		"page.scroll",
		({ tabId, dx, dy, steps, ref, selector } = {}) =>
			scroll({ tabId, dx, dy, steps, ref, selector }),
	],
	[
		"page.screenshot",
		({ tabId, format, fullPage } = {}) =>
			screenshotPage({ tabId, format, fullPage }),
	],
	["page.console.list", ({ tabId } = {}) => listConsole(tabId)],
	[
		"page.network.list",
		({ tabId, query, since, waitForAction } = {}) =>
			listNetwork(tabId, {
				query,
				since,
				waitForAction,
			}),
	],
	[
		"page.network.get",
		({ tabId, requestId } = {}) => networkRequest(tabId, requestId),
	],
	[
		"page.waitFor",
		({ tabId, kind, value, timeoutMs } = {}) =>
			waitFor({ tabId, kind, value, timeoutMs }),
	],
	[
		"cdp.call",
		async ({ tabId, method, params } = {}) => ({
			result: await sendCommand(tabId, method, params),
		}),
	],
	[
		"automation.cleanup",
		async ({ sessionKey, closeOwnTabs } = {}) => {
			const result = await cleanupAutomation({ sessionKey, closeOwnTabs });
			if (result.releasedWindow !== undefined)
				await releaseWindowCapture(result.releasedWindow);
			return { closed: result.closed };
		},
	],
]);

/**
 * 路由一条命令。
 * 动作名不在表里抛 `Unknown action: …`。
 * 需要标签 id 的动作先取 target 并开日志抓取，改元素的动作前后各拍一次快照比出变更量。
 * @param {string} action 动作名
 * @param {Record<string, unknown>} [params] 动作参数
 * @returns {Promise<unknown>} 动作的结果
 */
export async function dispatch(action, params = {}) {
	if (!routes.has(action)) throw new Error(`Unknown action: ${action}`);
	const route = routes.get(action);
	if (!TAB_ACTIONS.has(action)) return await route(params);

	const tabId = await tabIdOf(action, params);
	if (action === "page.dialog") return await route({ ...params, tabId });
	assertNoDialog(tabId);
	return await untilDialog(tabId, perform(action, route, params, tabId));
}

async function perform(action, route, params, tabId) {
	await startCapture(tabId);
	const withTab = { ...params, tabId };
	if (!CHANGED_ACTIONS.has(action)) {
		if (
			["page.navigate", "page.history", "page.evaluate", "page.hover"].includes(
				action,
			)
		)
			markAction(tabId);
		return await route(withTab);
	}
	const { trackText, diffText } = params;
	const baseline = await markBaseline(tabId, { trackText, diffText });
	const before = OPENING_ACTIONS.has(action)
		? await windowBaseline(tabId)
		: undefined;
	markAction(tabId);
	const result = await route(withTab);
	// 到这里动作已经生效。观察失败单独报告，不能让调用方重做一次点击。
	const reply = { ...result };
	// 先等响应落地，再查新标签和变更。接口还没回时，读到的只是旧内容。
	if (params.settleMs)
		await settle(tabId, {
			timeoutMs: params.settleMs,
			// 懒加载由滚动触发，常隔一两拍才发请求。
			...(action === "page.scroll" && { quietMs: ARRIVAL_QUIET_MS }),
		});
	if (before) {
		try {
			await followOpened(tabId, before, params, reply);
		} catch (error) {
			reply.note = `opened tabs unavailable: ${messageOf(error)}`;
		}
	}
	try {
		if (reply.adopted !== undefined) {
			if (params.snapshot) {
				const payload = await collectPage(reply.adopted, params.snapshot);
				reply.snapshot = await snapshotFromPayload(
					reply.adopted,
					payload,
					params.snapshot,
				);
			}
		} else {
			const fieldRef =
				action === "page.type" && !params.key && !result?.option
					? params.ref
					: undefined;
			const options = params.snapshot ?? { mode: "changes" };
			const payload = await collectPage(tabId, {
				...options,
				...(diffText && { diffText }),
				...(fieldRef && { fieldRef, fieldText: params.text }),
			});
			if (fieldRef && typeof payload.fieldChanged === "boolean")
				reply.fieldChanged = payload.fieldChanged;
			if (fieldRef && typeof payload.fieldMatches === "boolean")
				reply.fieldMatches = payload.fieldMatches;
			if (baseline?.url && payload?.url && baseline.url !== payload.url)
				reply.navigated = true;
			if (params.trackText && typeof baseline.bodyText === "string")
				reply.textChanged = baseline.bodyText !== payload.bodyText;
			reply.changed = await changesSince(tabId, baseline, payload);
			if (params.snapshot)
				reply.snapshot = await snapshotFromPayload(
					tabId,
					payload,
					params.snapshot,
				);
		}
	} catch (error) {
		const message = messageOf(error);
		if (params.snapshot || !PAGE_GONE.test(message))
			reply.snapshotError = message;
	}
	const downloads = await takeDownloads(tabId).catch(() => []);
	if (downloads.length > 0) reply.downloads = downloads;
	return reply;
}

function messageOf(error) {
	return error instanceof Error ? error.message : String(error);
}

/** 固定动作前的窗口和标签集合，不能把换窗口当作开新页。 */
async function windowBaseline(tabId) {
	const { windowId } = await chrome.tabs.get(tabId);
	const tabs = await chrome.tabs.query({ windowId });
	return { windowId, ids: new Set(tabs.map((tab) => tab.id)) };
}

async function openedSince(tabId, { windowId, ids }) {
	const tabs = await chrome.tabs.query({ windowId });
	const added = tabs.filter(
		(tab) => Number.isInteger(tab.id) && !ids.has(tab.id),
	);
	if (added.length && !tabs.some((tab) => tab.id === tabId))
		throw new Error("source tab left its window");
	const opened = added
		.filter((tab) => tab.openerTabId === tabId)
		.map(({ id, active, title, url }) => ({ id, active, title, url }));
	return { opened, unconfirmed: added.length > opened.length };
}

/** 只重查标签列表。active 只代表窗口里的活动页，不证明是本次动作打开的。 */
async function followOpened(tabId, before, params, reply) {
	let found = await openedSince(tabId, before);
	if (params.waitForOpened === true) {
		for (const ms of [100, 200, 300, 400]) {
			if (found.opened.length) break;
			await new Promise((resolve) => setTimeout(resolve, ms));
			found = await openedSince(tabId, before);
		}
	}
	if (!found.opened.length) {
		if (found.unconfirmed)
			reply.note = "a new tab appeared from elsewhere; target unchanged";
		else if (params.waitForOpened === true)
			reply.note = "no new tab within 1s; target unchanged";
		return;
	}
	reply.opened = found.opened;
	if (found.opened.length !== 1) {
		reply.note = "multiple child tabs; target unchanged";
		return;
	}
	const [next] = found.opened;
	if (Number.isInteger(params.openedTimeoutMs)) {
		try {
			await waitForTabLoad(next.id, params.openedTimeoutMs);
		} catch (error) {
			reply.note = `opened tab still loading: ${messageOf(error)}`;
		}
		// 加载期间可能又开了一个子页，或原来的候选已经离开。
		reply.opened = (await openedSince(tabId, before)).opened;
		if (reply.opened.length !== 1 || reply.opened[0].id !== next.id) {
			reply.note = "child tabs changed during load; target unchanged";
			return;
		}
	}
	if (typeof params.sessionKey !== "string") return;
	try {
		await adoptTarget({
			sessionKey: params.sessionKey,
			tabId: next.id,
			openerTabId: tabId,
		});
		reply.adopted = next.id;
		if (params.settleMs) {
			await startCapture(next.id);
			await settle(next.id, {
				timeoutMs: params.settleMs,
				quietMs: ARRIVAL_QUIET_MS,
			});
			const { title, url } = await chrome.tabs.get(next.id);
			Object.assign(reply.opened[0], { title, url });
		}
	} catch (error) {
		reply.note = `target not switched: ${messageOf(error)}`;
	}
}

/** 点名的标签 id 不合法就报错：退回会话 target 会作用到别的标签上。 */
function requireTabId(tabId) {
	if (!Number.isInteger(tabId))
		throw new Error(`bad_args: tabId must be an integer, got ${tabId}`);
	return tabId;
}

/**
 * 命令作用的标签：调用方点了标签就用它，否则用本会话的自动化 target。
 * @returns {Promise<number>} 标签 id
 */
async function tabIdOf(action, params) {
	if (params.tabId !== undefined) return requireTabId(params.tabId);
	return targetFor({ sessionKey: params.sessionKey, action });
}

/** 自绘下拉框点开后，选项最多等这么久。远程选项常要先请求一次。 */
const OPTIONS_MS = 2000;

/** 在下拉框里按名称选一项。原生的由页面直接改，自绘的点开后点选项。不是下拉框时返回 null。 */
async function choose(tabId, { text, ...target }) {
	let found = await chooseOption(tabId, { ...target, text });
	if (!found?.custom) return found;
	if (!found.ref) {
		await click({ tabId, ...(await locator(tabId, target)) });
		const deadline = Date.now() + OPTIONS_MS;
		do {
			await new Promise((resolve) => setTimeout(resolve, 100));
			found = await chooseOption(tabId, { ...target, text, opened: true });
		} while (!found?.ref && Date.now() < deadline);
	}
	if (!found?.ref)
		throw new Error(
			`page_error: no single option "${text}"; ${found?.options ? `options: ${found.options}` : "the dropdown was clicked but listed none; read the page"}`,
		);
	await click({ tabId, ...(await locator(tabId, { ref: found.ref })) });
	return { option: found.option };
}

/** 指针层的入参：ref 换成元素中心的视口坐标，其余原样。 */
async function atPoint({ tabId, ...target }) {
	return { tabId, ...(await locator(tabId, target)) };
}

/** 原生下拉框点开后是系统画的列表，页面和截图都看不到，也点不了。 */
function assertClickable(element) {
	if (element?.tag === "select")
		throw new Error(
			`page_error: native dropdown; pick an option with type. Options: ${element.options}`,
		);
}

/** 点击的目标。坐标没有元素可查，原样放行。 */
async function clickable({ tabId, ...target }) {
	if (target.selector) {
		const { element } = await elementAt(tabId, { selector: target.selector });
		assertClickable(element);
	}
	return { tabId, ...(await locator(tabId, target, assertClickable)) };
}

/**
 * 指针层认 selector 或坐标，ref 由快照解析成坐标。
 * @returns {Promise<{ selector?: string, x?: number, y?: number }>} 定位
 */
async function locator(tabId, target = {}, check = undefined) {
	const { ref, selector, x, y } = target;
	if (typeof ref !== "string" || ref === "") return { selector, x, y };
	const { element } = await elementAt(tabId, { ref, scroll: true });
	check?.(element);
	const rect = element?.rect;
	if (!rect) throw new Error(`page_error: ref ${ref} is not on the page`);
	return {
		x: rect.x + rect.width / 2,
		y: rect.y + rect.height / 2,
		verify: (point) => elementAt(tabId, { ref, point, replacing: !point }),
	};
}
