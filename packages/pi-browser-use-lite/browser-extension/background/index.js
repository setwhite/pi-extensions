import { onCommitted } from "./capture.js";
import { dispatch } from "./dispatch.js";
import { forgetPrefixes } from "./ledger.js";
import { ATTACHED_WINDOW_KEY_PREFIX, WINDOW_KEY_PREFIX } from "./tabs.js";
import {
	forgetClosedWindow,
	OWNED_KEY_PREFIX,
	TARGET_KEY_PREFIX,
} from "./target.js";
import { ensurePortDefault, startTransport } from "./transport.js";

const POLL_ALARM_NAME = "pi-browser-use:poll";
const POLL_ALARM_MINUTES = 0.5;

/** 武装轮询用的 alarm。重复调用是安全的：同名 alarm 会被替换。 */
function armPollAlarm() {
	chrome.alarms.create(POLL_ALARM_NAME, {
		periodInMinutes: POLL_ALARM_MINUTES,
	});
}

let polling = false;

/** 起轮询。重复调用是安全的：一次只跑一个循环。 */
function startPolling() {
	if (polling) return;
	polling = true;
	const transport = startTransport({
		version: chrome.runtime.getManifest().version,
		dispatch,
	});
	// 循环无论正常结束还是抛错都要放开闸门，否则 1 秒定时器再也起不来。
	void transport.done.then(stopPolling, stopPolling);

	function stopPolling() {
		polling = false;
	}
}

/** 醒来后把 alarm 续上，并确保轮询在跑。 */
function onWake() {
	armPollAlarm();
	startPolling();
}

/** 刚装上：先把默认端口写进 storage，用户打开就知道该改哪个键。不等它写完就起轮询。 */
function onInstalled() {
	void ensurePortDefault();
	onWake();
}

/** 浏览器刚启动：上一次的台账一律作废——标签 id 与窗口 id 都可能被重新分配。 */
async function onBrowserStart() {
	try {
		await forgetPrefixes([
			TARGET_KEY_PREFIX,
			OWNED_KEY_PREFIX,
			ATTACHED_WINDOW_KEY_PREFIX,
			WINDOW_KEY_PREFIX,
		]);
	} catch (error) {
		// 清不掉也要让轮询起来，把原因留在扩展的控制台里。
		console.warn("could not forget the previous automation ledger:", error);
	}
	onWake();
}

/** 只认自己的 alarm：唤醒前的第一件事是续上它，然后让轮询起跑。 */
function onPollAlarm(alarm) {
	if (alarm.name !== POLL_ALARM_NAME) return;
	onWake();
}

/** 用户关掉窗口后，清掉指向它的接管记录。 */
function onWindowRemoved(windowId) {
	void forgetClosedWindow(windowId).catch((error) => {
		console.warn("could not forget the closed window:", error);
	});
}

chrome.webNavigation.onCommitted.addListener(onCommitted);
chrome.windows.onRemoved.addListener(onWindowRemoved);
chrome.runtime.onInstalled.addListener(onInstalled);
chrome.runtime.onStartup.addListener(onBrowserStart);
chrome.alarms.onAlarm.addListener(onPollAlarm);
armPollAlarm();
// 每秒叫一次轮询：alarm 的周期最短 0.5 分钟，轮询循环退过一次不该等这么久。
setInterval(startPolling, 1000);
