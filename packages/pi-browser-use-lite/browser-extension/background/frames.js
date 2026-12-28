/**
 * 跨域 iframe。页面脚本进不去，经调试器进：独立进程的 frame 有自己的子会话，
 * 同进程的在父会话里建隔离世界。两种都跑同一份采集脚本，结果并进顶层快照。
 */

import { sendCommand } from "./input/debugger.js";

const WORLD = "pi-browser-use";
const MAX_FRAMES = 8;
const MAX_DEPTH = 3;
/** 更小的多半是埋点和占位，不值得读，也不提示。 */
const MIN_WIDTH = 40;
const MIN_HEIGHT = 12;
/** 一个 frame 卡住不能拖住整张快照。 */
const FRAME_MS = 1_500;
/** 引用的前几位是文档的随机标识，见 page/snapshot.js 的 makeToken。 */
const TOKEN_CHARS = 4;

/** tabId → frameId → 子会话。 */
const sessions = new Map();
/** tabId → 引用标识 → frame。 */
const homes = new Map();
let script;

globalThis.chrome?.debugger?.onEvent?.addListener(onEvent);
globalThis.chrome?.debugger?.onDetach?.addListener(({ tabId } = {}) =>
	forget(tabId),
);
globalThis.chrome?.tabs?.onRemoved?.addListener(forget);

function forget(tabId) {
	sessions.delete(tabId);
	homes.delete(tabId);
}

function childOf(map, tabId) {
	if (!map.has(tabId)) map.set(tabId, new Map());
	return map.get(tabId);
}

function onEvent({ tabId } = {}, method, params) {
	if (method === "Target.attachedToTarget") {
		if (params.targetInfo.type !== "iframe") return;
		childOf(sessions, tabId).set(params.targetInfo.targetId, params.sessionId);
		// 嵌在它里面的 frame 由它自己的会话报告。
		void watchFrames(tabId, params.sessionId).catch(() => {});
	} else if (method === "Target.detachedFromTarget") {
		const known = sessions.get(tabId);
		for (const [frameId, sessionId] of known ?? [])
			if (sessionId === params.sessionId) known.delete(frameId);
	}
}

/** 让独立进程的 iframe 一出现就挂上子会话。 */
export function watchFrames(tabId, sessionId) {
	return sendCommand(
		tabId,
		"Target.setAutoAttach",
		{
			autoAttach: true,
			waitForDebuggerOnStart: false,
			flatten: true,
			filter: [{ type: "iframe" }, { exclude: true }],
		},
		sessionId,
	);
}

async function evaluate(tabId, { sessionId, contextId }, expression, options) {
	const response = await sendCommand(
		tabId,
		"Runtime.evaluate",
		{
			expression,
			returnByValue: true,
			...(contextId !== undefined && { contextId }),
			...options,
		},
		sessionId,
	);
	if (response?.exceptionDetails)
		throw new Error("page_error: frame script failed");
	return response?.result;
}

/** 在 frame 里跑采集脚本的一个操作。 */
export async function run(tabId, frame, op, args) {
	const { value } = await evaluate(
		tabId,
		frame,
		`(() => { try { return { ok: true, value: __piChromeSnapshotPage.${op}(${JSON.stringify(args)}) } } catch (error) { return { ok: false, error: String(error?.message ?? error) } } })()`,
	);
	if (!value?.ok) throw new Error(`page_error: ${value?.error}`);
	return value.value;
}

/** 在父文档里对 iframe 元素求位置，顺带核对命中。 */
async function boxOf(tabId, frame, point) {
	const { sessionId } = frame.parent;
	const response = await sendCommand(
		tabId,
		"Runtime.callFunctionOn",
		{
			objectId: frame.owner,
			functionDeclaration:
				"function (point) { return globalThis.__piChromeSnapshotPage.frameBox(this, point) }",
			arguments: [{ value: point }],
			returnByValue: true,
		},
		sessionId,
	);
	if (response?.exceptionDetails || !response?.result?.value)
		throw new Error("frame is gone");
	return response.result.value;
}

async function enter(tabId, parent, index) {
	const { objectId } = await evaluate(
		tabId,
		parent,
		`__piChromeSnapshotPage.blockedFrame(${index})`,
		{ returnByValue: false },
	);
	const { node } = await sendCommand(
		tabId,
		"DOM.describeNode",
		{ objectId },
		parent.sessionId,
	);
	const sessionId = sessions.get(tabId)?.get(node.frameId) ?? parent.sessionId;
	const { executionContextId } = await sendCommand(
		tabId,
		"Page.createIsolatedWorld",
		{ frameId: node.frameId, worldName: WORLD },
		sessionId,
	);
	const frame = {
		sessionId,
		contextId: executionContextId,
		owner: objectId,
		parent,
	};
	script ??= fetch(chrome.runtime.getURL("page/snapshot.js")).then((r) =>
		r.text(),
	);
	await evaluate(tabId, frame, await script);
	return frame;
}

function hostOf(url) {
	return URL.canParse(url) ? new URL(url).host || "frame" : "frame";
}

function merge(payload, child, box) {
	const host = hostOf(child.url);
	for (const element of child.elements) {
		const { rect } = element;
		payload.elements.push({
			...element,
			frame: element.frame ? `${host} ${element.frame}` : host,
			...(rect && { rect: { ...rect, x: rect.x + box.x, y: rect.y + box.y } }),
		});
	}
	for (const key of ["fieldChanged", "fieldMatches"])
		if (key in child) payload[key] = child[key];
	payload.headings?.push(...(child.headings ?? []));
	if (!child.bodyText) return;
	const text = `[frame ${host}]\n${child.bodyText}`;
	if (payload.records) {
		if (!payload.bodyText) payload.records.length = 0;
		payload.records.push(...(child.records ?? []));
	}
	payload.bodyText = payload.bodyText ? `${payload.bodyText}\n\n${text}` : text;
}

function within(ms, work) {
	let timer;
	return Promise.race([
		work,
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error("frame timed out")), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/**
 * 把跨域 iframe 的内容并进快照。读不到的留在 `blockedFrames` 里提示。
 * @param {number} tabId 标签 id
 * @param {object} payload 父文档的采集结果，原地补充
 * @param {object} args 采集选项
 */
export async function collectFrames(
	tabId,
	payload,
	args,
	parent = {},
	depth = 1,
) {
	const boxes = (payload.frames ?? []).map((box, index) => ({ ...box, index }));
	const worth = boxes.filter(
		({ width, height }) => width >= MIN_WIDTH && height >= MIN_HEIGHT,
	);
	let missed = Math.max(0, worth.length - MAX_FRAMES);
	const read = await Promise.all(
		worth.slice(0, MAX_FRAMES).map(async (box) => {
			try {
				return await within(
					FRAME_MS,
					(async () => {
						const frame = await enter(tabId, parent, box.index);
						const child = await run(tabId, frame, "collect", args);
						childOf(homes, tabId).set(child.token, frame);
						if (depth < MAX_DEPTH)
							await collectFrames(tabId, child, args, frame, depth + 1);
						return { child, box };
					})(),
				);
			} catch {
				missed++;
			}
		}),
	);
	for (const item of read) {
		if (!item) continue;
		merge(payload, item.child, item.box);
		missed += item.child.blockedFrames;
	}
	payload.blockedFrames = missed;
}

/** 这个引用在哪个跨域 frame 里。顶层和同源 frame 的引用返回 undefined。 */
export function frameOf(tabId, ref) {
	return homes.get(tabId)?.get(String(ref).slice(0, TOKEN_CHARS));
}

/** 从顶层到目标 frame 的偏移。给了点就逐层核对没有被盖住。 */
async function offsetOf(tabId, frame, point) {
	const chain = [];
	for (let at = frame; at?.owner; at = at.parent) chain.unshift(at);
	const offset = { x: 0, y: 0 };
	let view;
	for (const at of chain) {
		const box = await boxOf(
			tabId,
			at,
			point && { x: point.x - offset.x, y: point.y - offset.y },
		);
		if (box.covered)
			throw new Error(
				"page_error: target moved or covered; take a new snapshot",
			);
		view ??= box.view;
		offset.x += box.x;
		offset.y += box.y;
	}
	return { ...offset, view };
}

/** 与 page/snapshot.js 的 inspect 同义，坐标换算成顶层视口。 */
export async function inspectInFrame(tabId, frame, { point, scroll, ...args }) {
	try {
		if (point) {
			const { x, y } = await offsetOf(tabId, frame, point);
			return await run(tabId, frame, "inspect", {
				...args,
				point: { x: point.x - x, y: point.y - y },
			});
		}
		const found = await run(tabId, frame, "inspect", {
			...args,
			...(scroll && { scroll: "center" }),
		});
		const { rect } = found.element;
		let offset = await offsetOf(tabId, frame);
		const middle = offset.y + rect.y + rect.height / 2;
		// 子 frame 的滚动不一定带动外层页面。
		if (scroll && (middle < 0 || middle > offset.view.height)) {
			await sendCommand(tabId, "Runtime.evaluate", {
				expression: `scrollBy({ top: ${middle - offset.view.height / 2}, behavior: "instant" })`,
			});
			offset = await offsetOf(tabId, frame);
		}
		found.element.rect = {
			...rect,
			x: rect.x + offset.x,
			y: rect.y + offset.y,
		};
		found.element.frame = hostOf(found.url);
		return found;
	} catch (error) {
		if (/^page_error: /.test(error?.message)) throw error;
		throw new Error(
			`page_error: ref ${args.ref} is stale; take a new snapshot`,
		);
	}
}
