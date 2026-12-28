/**
 * 调试器通道：按标签缓存 attach，发原始 CDP 命令。
 * 只碰 chrome.debugger；不激活标签，不做 DOM 假事件回退（DEC-0007）。
 */

/** 已挂上的标签 → 本次挂载的序号。attach 每次都要走一次 API，缓存省掉往返。 */
const attachedTabs = new Map();
let attachments = 0;

/** 已经订过的那份 chrome.debugger。指到它就是为了每个 worker 只订一次。 */
let subscribedTo;

/**
 * 标签不在的时候把缓存条目丢掉：浏览器把会话收回了（onDetach）或标签关掉了（onRemoved），
 * 缓存里的死条目会让下一次 attach 被跳过，命令直接撞上「not attached」。
 */
function subscribe() {
	const debuggerApi = globalThis.chrome?.debugger;
	if (debuggerApi === undefined || subscribedTo === debuggerApi) return;
	subscribedTo = debuggerApi;
	debuggerApi.onDetach?.addListener((source) =>
		attachedTabs.delete(source?.tabId),
	);
	globalThis.chrome?.tabs?.onRemoved?.addListener((tabId) =>
		attachedTabs.delete(tabId),
	);
}

/**
 * 这个标签的调试器还挂着没有。放弃命令时调试器先被摘掉，
 * 之后收尾路径不该再发 CDP：那条命令只会以 Detached 失败，把原始错误盖掉。
 * @param {number} tabId 标签 id
 * @returns {boolean} 是否还挂着
 */
export function isAttached(tabId) {
	return attachedTabs.has(tabId);
}

/**
 * 当前这次挂载的序号，没挂着是 undefined。
 * CDP 域跟着挂载走：序号变了，之前开的域就都没了。
 * @param {number} tabId 标签 id
 * @returns {number | undefined} 序号
 */
export function attachmentOf(tabId) {
	return attachedTabs.get(tabId);
}

/**
 * 我们主动摘过几次调试器。摘下之后残留的 CDP 调用会报 Detached，
 * 那不是会话丢了，别自愈重挂——那会把已经放弃的命令重新跑起来。
 */
let released = 0;

/**
 * 摘掉所有调试器。命令被放弃时用它取消：CDP 没有别的取消手段，
 * 摘掉之后正在等的调用会立刻以 Detached 失败。
 */
export async function releaseAll() {
	released += 1;
	const tabs = [...attachedTabs.keys()];
	attachedTabs.clear();
	for (const tabId of tabs) {
		try {
			await chrome.debugger.detach({ tabId });
		} catch {
			// 已经在的标签没有可摘的会话，这正是想要的状态。
		}
	}
}

/**
 * 只摘掉一个标签的调试器，用于释放用户接管的标签。清掉缓存，
 * 已经不在的会话不算失败。
 * @param {number} tabId 标签 id
 */
export async function detachTab(tabId) {
	attachedTabs.delete(tabId);
	try {
		await chrome.debugger.detach({ tabId });
	} catch {
		// 标签已经关掉或调试器已被用户关掉，正是想要的状态。
	}
}

/** chrome.scripting 因权限拒绝时的文案。Chrome 在不同页面上报的四种。 */
const SCRIPTING_DENIED =
	/Cannot access contents of url|Cannot access .+ at origin|Extension manifest must request permission|matchAboutBlank must be true/i;

/** Chrome 在扩展重载、导航收尾时会短暂拒绝 attach；这种失败重试一次。 */
const TRANSIENT_ATTACH =
	/Cannot access (a )?chrome-extension|Cannot access contents of|Another debugger|Target closed|No tab with id/i;

/**
 * 挂上标签的调试器。已挂过就直接返回。
 * @param {number} tabId 标签 id
 * @returns {Promise<void>}
 */
export async function attach(tabId) {
	requireDebugger();
	subscribe();
	if (attachedTabs.has(tabId)) return;
	await detachStaleTarget(tabId);
	try {
		await chrome.debugger.attach({ tabId }, "1.3");
	} catch (error) {
		if (!TRANSIENT_ATTACH.test(errorMessage(error)))
			throw new Error(`cdp_unavailable: ${errorMessage(error)}`);
		await sleep(180);
		try {
			await chrome.debugger.attach({ tabId }, "1.3");
		} catch (retry) {
			// 挂不上的原因（开发者工具占着、别的扩展占着）只有这一处能说清。
			throw new Error(`cdp_unavailable: ${errorMessage(retry)}`);
		}
	}
	attachedTabs.set(tabId, ++attachments);
}

/** attach 前先摘掉这个标签上的残留会话：扩展重载后 Chrome 偶尔留着半死的 target。 */
async function detachStaleTarget(tabId) {
	let targets = [];
	try {
		targets = (await chrome.debugger.getTargets?.()) ?? [];
	} catch {
		return;
	}
	if (
		!Array.isArray(targets) ||
		!targets.some((target) => target?.tabId === tabId && target.attached)
	)
		return;
	await chrome.debugger.detach({ tabId }).catch(() => {});
	await sleep(80);
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 发一条原始 CDP 命令。会话被浏览器收回时自愈一次。
 * @param {number} tabId 标签 id
 * @param {string} method CDP 方法名
 * @param {Record<string, unknown>} [params] CDP 参数
 * @param {string} [sessionId] 子会话，跨域 iframe 用
 * @returns {Promise<unknown>} CDP 的返回
 */
export async function sendCommand(tabId, method, params, sessionId) {
	await attach(tabId);
	const generation = released;
	try {
		return await chrome.debugger.sendCommand(
			sessionId === undefined ? { tabId } : { tabId, sessionId },
			method,
			params,
		);
	} catch (error) {
		// 自己摘掉的不算会话丢了：重挂只会让放弃掉的命令接着跑。
		// 子会话跟着 frame 走，重挂标签也换不回来。
		if (!isSessionGone(error) || generation !== released || sessionId)
			throw error;
		await reconnect(tabId);
		return chrome.debugger.sendCommand({ tabId }, method, params);
	}
}

/**
 * 在页面里求值一次，返回结果值。
 * @param {number} tabId 标签 id
 * @param {string} expression JavaScript 表达式
 * @param {{ userGesture?: boolean, awaitPromise?: boolean, timeoutMs?: number }} [options] `userGesture` 给页面一次用户激活，`awaitPromise` 等 Promise
 * @returns {Promise<unknown>} 求值结果
 */
export async function evaluate(tabId, expression, options = {}) {
	const response = await sendCommand(tabId, "Runtime.evaluate", {
		expression,
		returnByValue: true,
		userGesture: options.userGesture === true,
		awaitPromise: options.awaitPromise === true,
		...(options.replMode === true && { replMode: true }),
		...(options.timeoutMs === undefined ? {} : { timeout: options.timeoutMs }),
	});
	if (response?.exceptionDetails)
		throw new Error(
			`page_error: ${exceptionMessage(response.exceptionDetails)}`,
		);
	return response?.result?.value;
}

/**
 * 跑 executeScript；被权限拒绝时改走 CDP 的 Runtime.evaluate。
 * @param {object} options
 * @param {number} options.tabId 标签 id
 * @param {Function} options.func 要注入页面的函数
 * @param {unknown[]} [options.args] 函数的参数
 * @param {string} [options.world] 执行世界
 * @returns {Promise<unknown>} 与 chrome.scripting.executeScript 同形：`[{ result }]`
 */
export async function executeScriptWithFallback({
	tabId,
	func,
	args = [],
	world = "MAIN",
}) {
	try {
		return await chrome.scripting.executeScript({
			target: { tabId },
			func,
			args,
			world,
		});
	} catch (error) {
		if (!isAccessDenied(error)) throw error;
		const response = await sendCommand(tabId, "Runtime.evaluate", {
			expression: `(${func.toString()})(...${jsonArgs(args)})`,
			returnByValue: true,
			awaitPromise: true,
		});
		if (response.exceptionDetails)
			throw new Error(
				`page_error: ${exceptionMessage(response.exceptionDetails)}`,
			);
		return [{ result: response.result?.value }];
	}
}

/**
 * 把注入目录里的经典脚本送进页面。被权限拒绝时读源码改走 CDP。
 * @param {object} options
 * @param {number} options.tabId 标签 id
 * @param {string} options.path 相对扩展根目录的路径
 * @param {string} [options.world] 执行世界
 * @returns {Promise<unknown>} 与 chrome.scripting.executeScript 同形
 */
export async function injectScriptFile({ tabId, path, world = "MAIN" }) {
	try {
		return await chrome.scripting.executeScript({
			target: { tabId },
			files: [path],
			world,
		});
	} catch (error) {
		if (!isAccessDenied(error)) throw error;
		await evaluate(tabId, await readScriptSource(path));
		return [{ result: undefined }];
	}
}

/** 读扩展自己的脚本源码；扩展资源不受页面 CSP 管。 */
async function readScriptSource(path) {
	const response = await fetch(chrome.runtime.getURL(path));
	return await response.text();
}

/** 会话失效的自愈：清缓存，detach 残留，再挂一次。只重试一次由调用方保证。 */
async function reconnect(tabId) {
	attachedTabs.delete(tabId);
	try {
		await chrome.debugger.detach({ tabId });
	} catch (error) {
		// 残留条目可能已经不在。只有「没挂上」可以吞，其它错误照抛。
		if (!isNotAttached(error)) throw error;
	}
	await attach(tabId);
}

/**
 * 取页面异常的首行原文。Chrome 把 `text` 写成 `Uncaught`，原文在 `exception.description`。
 * @param {{ exception?: { description?: string, value?: unknown }, text?: string }} details 异常详情
 * @returns {string} 首行
 */
function exceptionMessage(details) {
	const raw =
		details?.exception?.description ??
		details?.exception?.value ??
		details?.text ??
		"evaluation failed";
	return String(raw).split("\n")[0];
}

function errorMessage(error) {
	return error instanceof Error ? error.message : String(error);
}

function isSessionGone(error) {
	const message = errorMessage(error);
	return message.includes("Detached") || message.includes("not attached");
}

function isNotAttached(error) {
	return errorMessage(error).includes("not attached");
}

function isAccessDenied(error) {
	return SCRIPTING_DENIED.test(errorMessage(error));
}

function jsonArgs(args) {
	try {
		return JSON.stringify(args);
	} catch (error) {
		throw new Error("args must be JSON-serializable", { cause: error });
	}
}

function requireDebugger() {
	if (!chrome.debugger)
		throw new Error("cdp_unavailable: chrome.debugger is not available");
}
