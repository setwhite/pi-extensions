/** 等页面安静下来：没有在途请求，DOM 也不再变化。 */

import { isLoading } from "../capture.js";
import { evaluate } from "../input/debugger.js";

const INTERVAL_MS = 100;
/** 动作后的安静期。接口请求在途时另计，所以可以很短。 */
const QUIET_MS = 200;

/** 只比规模，不回传正文。跑马灯只换文字不换长度时也算安静。 */
const MARK =
	'document.readyState + ":" + document.getElementsByTagName("*").length + ":" + (document.body?.textContent.length ?? 0)';

/**
 * 到上限仍不安静也正常返回：轮播和长轮询不该让读取失败。
 * @param {number} tabId 标签 id
 * @param {{ timeoutMs: number, quietMs?: number }} options 上限与安静期
 * @returns {Promise<{ waitedMs: number }>} 实际等了多久
 */
export async function settle(tabId, { timeoutMs, quietMs = QUIET_MS }) {
	const startedAt = Date.now();
	let last;
	let quietSince = startedAt;
	for (;;) {
		const mark = await markOf(tabId);
		const now = Date.now();
		if (mark === null) return { waitedMs: now - startedAt };
		if (mark === undefined || mark !== last || isLoading(tabId))
			quietSince = now;
		else if (now - quietSince >= quietMs) return { waitedMs: now - startedAt };
		last = mark;
		const left = timeoutMs - (now - startedAt);
		if (left <= 0) return { waitedMs: now - startedAt };
		await new Promise((resolve) =>
			setTimeout(resolve, Math.min(INTERVAL_MS, left)),
		);
	}
}

/** 正在换文档时读不到，返回 undefined 继续等。标签已关返回 null，不再等。 */
async function markOf(tabId) {
	try {
		return await evaluate(tabId, MARK);
	} catch {
		const tab = await chrome.tabs.get(tabId).catch(() => null);
		return tab ? undefined : null;
	}
}
