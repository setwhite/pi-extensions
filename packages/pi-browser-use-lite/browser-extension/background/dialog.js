/**
 * 页面弹窗。弹窗开着时页面脚本整个停住，注入、求值和输入都不会应答，
 * 所以动作一遇到弹窗就先返回，等它被回答后再给出结果。
 */

import { sendCommand } from "./input/debugger.js";

/** 只有一个去处的弹窗，直接确认并把内容转告调用方。 */
const NOTICES = new Set(["alert", "beforeunload"]);

/** 动作先返回、弹窗稍后才出现时，回答等它这么久。 */
const LATE_MS = 1_500;

/** tabId → 等人回答的弹窗。 */
const open = new Map();
/** tabId → 已自动确认、还没转告的弹窗内容。 */
const notices = new Map();
/** tabId → 被弹窗打断的动作。 */
const held = new Map();
/** tabId → 等弹窗出现的回调。 */
const waiters = new Map();

globalThis.chrome?.debugger?.onEvent?.addListener(onEvent);
globalThis.chrome?.debugger?.onDetach?.addListener(({ tabId } = {}) =>
	forget(tabId),
);
globalThis.chrome?.tabs?.onRemoved?.addListener(forget);

function forget(tabId) {
	for (const map of [open, notices, held]) map.delete(tabId);
}

function onEvent({ tabId } = {}, method, params) {
	if (method === "Page.javascriptDialogClosed") open.delete(tabId);
	if (method !== "Page.javascriptDialogOpening") return;
	const { type, message } = params;
	if (NOTICES.has(type)) {
		const text = type === "alert" ? message : "left with unsaved changes";
		notices.set(tabId, [...(notices.get(tabId) ?? []), `${type}: ${text}`]);
		void respond(tabId, { accept: true }).catch(() => {});
		return;
	}
	const dialog = { type, message };
	open.set(tabId, dialog);
	for (const resolve of waiters.get(tabId) ?? []) resolve(dialog);
	waiters.delete(tabId);
}

function respond(tabId, answer) {
	return sendCommand(tabId, "Page.handleJavaScriptDialog", answer);
}

/** 弹窗事件属于 Page 域。 */
export function watchDialogs(tabId) {
	return sendCommand(tabId, "Page.enable");
}

/** 开着弹窗时，除了回答它，什么都做不了。 */
export function assertNoDialog(tabId) {
	const dialog = open.get(tabId);
	if (dialog) throw new Error(`dialog_open: ${dialog.type}: ${dialog.message}`);
}

/** 弹窗先出现就给出它，否则 undefined。 */
async function openedBefore(tabId, work) {
	let opened;
	const settled = () => undefined;
	const dialog = await Promise.race([
		work.then(settled, settled),
		new Promise((resolve) => {
			opened = resolve;
			waiters.set(tabId, (waiters.get(tabId) ?? new Set()).add(resolve));
		}),
	]);
	waiters.get(tabId)?.delete(opened);
	return dialog;
}

/**
 * 跑一个动作，直到完成或弹出要回答的弹窗。被打断的动作留着，回答后接着等它。
 * @param {number} tabId 标签 id
 * @param {Promise<unknown>} work 已经在跑的动作
 * @returns {Promise<unknown>} 动作的结果，或 `{ dialog }`
 */
export async function untilDialog(tabId, work) {
	const dialog = await openedBefore(tabId, work);
	if (dialog) held.set(tabId, work);
	const result = dialog ? { dialog } : await work;
	const lines = notices.get(tabId);
	notices.delete(tabId);
	return lines && result && typeof result === "object"
		? { ...result, notices: lines }
		: result;
}

/**
 * 回答弹窗，再给出被它打断的那个动作的结果。
 * @param {number} tabId 标签 id
 * @param {boolean | string} answer 确认、取消，或 prompt 的文字
 * @returns {Promise<unknown>} 原动作的结果；弹窗不是由动作引出时为空对象
 */
export async function answerDialog(tabId, answer) {
	const dialog =
		open.get(tabId) ??
		(await openedBefore(
			tabId,
			new Promise((resolve) => setTimeout(resolve, LATE_MS)),
		));
	if (!dialog) throw new Error("page_error: no dialog is open");
	if (typeof answer === "string" && dialog.type !== "prompt")
		throw new Error(`bad_args: ${dialog.type} takes true or false`);
	const work = held.get(tabId) ?? Promise.resolve({});
	held.delete(tabId);
	open.delete(tabId);
	const result = untilDialog(tabId, work);
	await respond(tabId, {
		accept: answer !== false,
		...(typeof answer === "string" && { promptText: answer }),
	});
	return await result;
}
