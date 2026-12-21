import { evaluate, isAttached, sendCommand } from "./debugger.js";

/**
 * 点击目标文件输入。给了 ref 或 selector 时交给快照页脚本解析；都能定位时 ref 优先。
 * 没给定位时只接受页面里唯一一个文件输入，多个会报错避免传错地方。
 */
function clickExpression({ ref, selector }) {
	return `(() => {
	const locator = ${JSON.stringify({ ref, selector })};
	const page = globalThis.__piChromeSnapshotPage;
	let input;
	if (locator.ref || locator.selector) {
		if (!page || typeof page.resolve !== "function")
			throw new Error("page script did not install __piChromeSnapshotPage.resolve");
		input = page.resolve(locator);
	} else {
		const inputs = document.querySelectorAll('input[type="file"]');
		if (inputs.length === 0)
			throw new Error("page has no input[type=file]");
		if (inputs.length > 1)
			throw new Error("page has " + inputs.length + " input[type=file]; pass ref or selector to choose one");
		input = inputs[0];
	}
	const isFile =
		input?.tagName?.toLowerCase() === "input" &&
		(input.getAttribute("type") || "").toLowerCase() === "file";
	if (!isFile) {
		const label = locator.ref
			? "ref " + locator.ref
			: "selector " + locator.selector;
		throw new Error(
			"target " + label + " is not input[type=file]; pass the ref or selector of a file input",
		);
	}
	input.click();
	return true;
})()`;
}

/**
 * 上传文件：截获 file chooser，把路径挂到页面报告的文件输入上。不弹系统对话框。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @param {string[]} params.paths 宿主机上的绝对路径
 * @param {number} params.timeoutMs 等 file chooser 的上限
 * @param {string} [params.ref] 目标文件输入的快照 ref
 * @param {string} [params.selector] 目标文件输入的 CSS 选择器，同时给 ref 时以 ref 为准
 * @returns {Promise<{ uploaded: string[] }>}
 */
export async function upload({ tabId, paths, timeoutMs, ref, selector } = {}) {
	requirePaths(paths);
	if (
		typeof timeoutMs !== "number" ||
		!Number.isFinite(timeoutMs) ||
		timeoutMs <= 0
	)
		throw new Error("bad_args: timeoutMs must be a positive number");
	requireOptionalString(ref, "ref");
	requireOptionalString(selector, "selector");
	await sendCommand(tabId, "Page.enable");
	await sendCommand(tabId, "Page.setInterceptFileChooserDialog", {
		enabled: true,
	});
	const chooser = waitForChooser(tabId, timeoutMs);
	try {
		const activated = await evaluate(
			tabId,
			clickExpression({ ref, selector }),
			{ userGesture: true },
		);
		if (activated !== true)
			throw new Error("page_error: page has no input[type=file]");
		const waited = await chooser.promise;
		if (waited.timedOut)
			throw new Error(`timeout: no file chooser opened within ${timeoutMs}ms`);
		const { opened } = waited;
		if (typeof opened?.backendNodeId !== "number")
			throw new Error("page_error: file chooser opened without an input node");
		await sendCommand(tabId, "DOM.setFileInputFiles", {
			backendNodeId: opened.backendNodeId,
			files: paths,
		});
		return { uploaded: paths };
	} finally {
		chooser.cancel();
		await closeChooser(tabId);
	}
}

/**
 * 关掉拦截。调试器已经被摘掉（命令到期、标签关掉）时不再发：
 * 那条命令只会以 Detached 失败，把这次上传真正的失败原因盖掉。
 */
async function closeChooser(tabId) {
	if (!isAttached(tabId)) return;
	try {
		await sendCommand(tabId, "Page.setInterceptFileChooserDialog", {
			enabled: false,
		});
	} catch {
		// 收尾失败不改变这次上传的结论：拦截跟着调试器会话一起消失，不会留在页面里。
	}
}

/**
 * 等本标签的 file chooser 打开。promise 只 resolve，超时作为 `{ timedOut: true }` 返回：
 * 触发点击先抛错时没有人 await 它，reject 会变成未处理的 rejection。
 * @param {number} tabId 标签 id
 * @param {number} timeoutMs 超时上限
 * @returns {{
 *   promise: Promise<{ timedOut?: true, opened?: Record<string, unknown> }>,
 *   cancel: () => void,
 * }}
 */
function waitForChooser(tabId, timeoutMs) {
	let timer;
	let listener;
	const promise = new Promise((resolve) => {
		timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
		listener = (source, method, params) => {
			if (method !== "Page.fileChooserOpened" || source?.tabId !== tabId)
				return;
			clearTimeout(timer);
			resolve({ opened: params });
		};
		chrome.debugger.onEvent.addListener(listener);
	});
	return {
		promise,
		cancel: () => {
			clearTimeout(timer);
			chrome.debugger.onEvent.removeListener(listener);
		},
	};
}

function requirePaths(paths) {
	if (!Array.isArray(paths) || paths.length === 0)
		throw new Error("bad_args: paths must be a non-empty array");
	for (const path of paths) {
		if (typeof path !== "string" || path === "")
			throw new Error("bad_args: every path must be a non-empty string");
	}
}

function requireOptionalString(value, name) {
	if (value !== undefined && typeof value !== "string")
		throw new Error(`bad_args: ${name} must be a string`);
}
