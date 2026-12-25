/**
 * 指针事件：移动、点击、悬停、拖动、滚轮。全部走 CDP，不做 DOM 假事件回退（DEC-0007）。
 * Chrome 会丢弃不可见页面的可信输入，所以除滚动外的入口先调 assertVisible：不可见就开焦点模拟，仍不可见才报错。
 */

import { elementAt } from "../page/snapshot.js";
import { evaluate, sendCommand } from "./debugger.js";

/**
 * 点击一个点或元素。事件序为 mouseMoved、mousePressed、mouseReleased。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @param {string} [params.selector] CSS 选择器，与坐标二选一
 * @param {number} [params.x] 视口坐标 x，与 y 一起给
 * @param {number} [params.y] 视口坐标 y
 * @returns {Promise<{ x: number, y: number }>} 实际点击的点
 */
export async function click({ tabId, ...target } = {}) {
	const kind = classifyTarget(target);
	await assertVisible(tabId);
	const point = await resolvePoint(tabId, kind, target);
	await movePointer(tabId, point);
	await target.verify?.(point);
	await dispatchMouse(tabId, "mousePressed", point, {
		button: "left",
		buttons: 1,
		clickCount: 1,
	});
	await dispatchMouse(tabId, "mouseReleased", point, {
		button: "left",
		buttons: 0,
		clickCount: 1,
	});
	return point;
}

/**
 * 悬停：把指针移到点或元素上，只发一次 mouseMoved。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @param {string} [params.selector] CSS 选择器，与坐标二选一
 * @param {number} [params.x] 视口坐标 x，与 y 一起给
 * @param {number} [params.y] 视口坐标 y
 * @returns {Promise<{ x: number, y: number }>}
 */
export async function hover({ tabId, ...target } = {}) {
	const kind = classifyTarget(target);
	await assertVisible(tabId);
	const point = await resolvePoint(tabId, kind, target);
	await movePointer(tabId, point);
	return point;
}

/**
 * 拖拽。从按下到松开之间发 steps 次鼠标移动，步数来自配置 input.dragSteps。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @param {object} params.from 起点：{ selector } 或 { x, y }
 * @param {object} params.to 终点：{ selector } 或 { x, y }
 * @param {number} params.steps 中间移动次数，来自配置 input.dragSteps
 * @returns {Promise<{ from: { x: number, y: number }, to: { x: number, y: number }, steps: number }>}
 */
export async function drag({ tabId, from, to, steps } = {}) {
	const fromKind = classifyTarget(from ?? {});
	const toKind = classifyTarget(to ?? {});
	requireSteps("dragSteps", steps);
	await assertVisible(tabId);
	const start = await resolvePoint(tabId, fromKind, from);
	const end = await resolvePoint(tabId, toKind, to);
	// 先移到起点：靠 :hover 才出现的拖拽把手要先收到经过，按下才抓得住。
	await movePointer(tabId, start);
	await dispatchMouse(tabId, "mousePressed", start, {
		button: "left",
		buttons: 1,
		clickCount: 1,
	});
	for (let step = 1; step <= steps; step++) {
		const ratio = step / steps;
		await dispatchMouse(
			tabId,
			"mouseMoved",
			{
				x: start.x + (end.x - start.x) * ratio,
				y: start.y + (end.y - start.y) * ratio,
			},
			{ button: "left", buttons: 1 },
		);
	}
	await dispatchMouse(tabId, "mouseReleased", end, {
		button: "left",
		buttons: 0,
		clickCount: 1,
	});
	return { from: start, to: end, steps };
}

/**
 * 可见页在内容区平分滚轮位移，停稳后核对，余量用一次 DOM scrollTo 补齐。
 * 隐藏页直接滚动文档或目标容器，按固定终点重试。返回实际移动量。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @param {number} [params.dx] 横向位移，正值向右
 * @param {number} [params.dy] 纵向位移，正值向下
 * @param {number} params.steps 事件次数，来自配置 input.scrollSteps
 * @param {string} [params.ref] 可滚动容器 ref
 * @param {string} [params.selector] 可滚动容器 CSS 选择器
 * @returns {Promise<{ deltaX: number, deltaY: number, steps: number }>} 实际位移与滚轮事件数
 */
export async function scroll({
	tabId,
	dx = 0,
	dy = 0,
	steps,
	ref,
	selector,
} = {}) {
	requireSteps("scrollSteps", steps);
	if (!isFiniteNumber(dx) || !isFiniteNumber(dy))
		throw new Error("bad_args: scroll deltas must be finite numbers");
	requireOptionalLocator(ref, selector);
	const deltaX = dx;
	const deltaY = dy;
	const state = await visibilityState(tabId);
	if (state === "hidden") {
		const actual = await scrollHidden(tabId, {
			deltaX,
			deltaY,
			ref,
			selector,
		});
		return { ...actual, steps: 0 };
	}
	if (state !== "visible")
		throw new Error(
			`page_error: could not read document.visibilityState for tab ${tabId}`,
		);
	return await scrollVisible(tabId, {
		deltaX,
		deltaY,
		steps,
		ref,
		selector,
	});
}

/** 隐藏页不保证运行动画帧。用固定终点重试，避免重复累加位移。 */
async function scrollHidden(tabId, { deltaX, deltaY, ref, selector }) {
	const start = await pageScroll(tabId, {
		op: "read",
		ref,
		selector,
		deltaX,
		deltaY,
	});
	const targetX = clamp(start.x + deltaX, 0, start.maxX);
	const targetY = clamp(start.y + deltaY, 0, start.maxY);
	for (let attempt = 0; attempt < 3; attempt++) {
		if (attempt > 0) await sleep(VISIBLE_WAIT_MS);
		const after = await pageScroll(tabId, {
			op: "scrollTo",
			ref,
			selector,
			x: targetX,
			y: targetY,
		});
		if (
			Math.abs(after.x - clamp(targetX, 0, after.maxX)) < 1 &&
			Math.abs(after.y - clamp(targetY, 0, after.maxY)) < 1
		)
			return {
				deltaX: cleanDelta(after.x - start.x),
				deltaY: cleanDelta(after.y - start.y),
			};
	}
	throw new Error(
		`page_error: hidden tab ${tabId} did not move to the requested scroll position`,
	);
}

/** 可见页：滚轮瞄准内容区，停稳后量出实际位置，余量交给 DOM 补。 */
async function scrollVisible(tabId, { deltaX, deltaY, steps, ref, selector }) {
	const start = await pageScroll(tabId, {
		op: "read",
		ref,
		selector,
		deltaX,
		deltaY,
		reveal: true,
		aim: true,
	});
	if (!isFiniteNumber(start.pointX) || !isFiniteNumber(start.pointY))
		throw new Error("page_error: could not find a plain wheel target");
	for (let step = 0; step < steps; step++) {
		// 窗口刚被盖住时不再出帧，滚轮事件不会应答。放弃它，余量由下面的 scrollTo 补。
		const answered = await within(
			WHEEL_ANSWER_MS,
			sendCommand(tabId, "Input.dispatchMouseEvent", {
				type: "mouseWheel",
				x: start.pointX,
				y: start.pointY,
				deltaX: deltaX / steps,
				deltaY: deltaY / steps,
				pointerType: "mouse",
			}),
		);
		if (!answered) break;
	}
	const settled = await pageScroll(tabId, {
		op: "read",
		ref,
		selector,
		settle: true,
	});
	const targetX = clamp(start.x + deltaX, 0, settled.maxX);
	const targetY = clamp(start.y + deltaY, 0, settled.maxY);
	const final =
		Math.abs(settled.x - targetX) < 1 && Math.abs(settled.y - targetY) < 1
			? settled
			: await pageScroll(tabId, {
					op: "scrollTo",
					ref,
					selector,
					x: targetX,
					y: targetY,
				});
	return {
		deltaX: cleanDelta(final.x - start.x),
		deltaY: cleanDelta(final.y - start.y),
		steps,
	};
}

/** 单次滚轮事件等应答的上限。 */
const WHEEL_ANSWER_MS = 1_000;

/** 在时限内完成返回 true。迟到的失败不再有人处理，吞掉。 */
async function within(ms, work) {
	let timer;
	try {
		return await Promise.race([
			work.then(() => true),
			new Promise((resolve) => {
				timer = setTimeout(() => resolve(false), ms);
			}),
		]);
	} finally {
		clearTimeout(timer);
		work.catch(() => {});
	}
}

function requireOptionalLocator(ref, selector) {
	if (ref !== undefined && selector !== undefined)
		throw new Error("bad_args: scroll takes ref or selector, not both");
	for (const value of [ref, selector])
		if (value !== undefined && (typeof value !== "string" || value === ""))
			throw new Error("bad_args: scroll locator must be a non-empty string");
}

function clamp(value, min, max) {
	return Math.max(min, Math.min(value, max));
}

function cleanDelta(value) {
	const rounded = Math.round(value * 1000) / 1000;
	return Object.is(rounded, -0) ? 0 : rounded;
}

async function pageScroll(tabId, args) {
	const value = await evaluate(
		tabId,
		`(${scrollPage})(${JSON.stringify(args)})`,
		{
			awaitPromise: true,
		},
	);
	if (
		!value ||
		typeof value !== "object" ||
		["x", "y", "maxX", "maxY"].some((key) => !isFiniteNumber(value[key]))
	)
		throw new Error("page_error: could not read scroll bounds");
	return value;
}

/** 页面内滚动脚本。按源码字符串化送进页面，所以函数体必须自包含。 */
async function scrollPage(args) {
	const {
		op,
		ref,
		selector,
		deltaX = 0,
		deltaY = 0,
		aim = false,
		reveal = false,
		settle = false,
		x: wantedX,
		y: wantedY,
	} = args;
	const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

	function targetOf() {
		if (!(ref || selector)) {
			const doc = document;
			return {
				doc,
				win: window,
				root: doc.scrollingElement || doc.documentElement,
				isDocument: true,
				element: null,
			};
		}
		const helper = globalThis.__piChromeSnapshotPage;
		if (!helper?.resolve)
			throw new Error("page snapshot helper is not installed");
		const element = helper.resolve(ref ? { ref } : { selector });
		const doc = element.ownerDocument;
		const win = doc.defaultView;
		const isDocument = element === doc.body || element === doc.documentElement;
		return {
			doc,
			win,
			root: isDocument ? doc.scrollingElement || doc.documentElement : element,
			isDocument,
			element: isDocument ? null : element,
		};
	}

	function measure(target) {
		const root = target.root;
		return {
			x: target.isDocument ? target.win.scrollX : root.scrollLeft,
			y: target.isDocument ? target.win.scrollY : root.scrollTop,
			maxX: Math.max(0, root.scrollWidth - root.clientWidth),
			maxY: Math.max(0, root.scrollHeight - root.clientHeight),
		};
	}

	function plainAt(target, x, y) {
		// document 在 shadow 边界只返回宿主；从目标所在的树命中实际内容。
		const tree = target.root.getRootNode();
		const hit = tree.elementFromPoint(x, y);
		if (!hit) return false;
		if (
			target.element &&
			hit !== target.element &&
			!target.element.contains(hit)
		)
			return false;
		for (
			let node = hit;
			node && node !== target.root && node !== target.doc.body;
			node = node.parentElement || node.getRootNode?.().host || null
		) {
			if (
				/^(input|textarea|select|button|option|a|iframe|frame|embed|object|video|audio)$/i.test(
					node.tagName || "",
				)
			)
				return false;
			const style = target.win.getComputedStyle(node);
			const scrollable = [style.overflowY, style.overflowX].some((value) =>
				/^(auto|scroll|overlay)$/.test(value),
			);
			if (
				scrollable &&
				(node.scrollHeight > node.clientHeight + 1 ||
					node.scrollWidth > node.clientWidth + 1)
			)
				return false;
		}
		return true;
	}

	// CDP 接收顶层视口坐标。逐层检查命中，避免把滚轮发给遮住 iframe 的元素。
	function topPoint(win, x, y) {
		while (win !== window) {
			const frame = win.frameElement;
			if (!frame) return null;
			const rect = frame.getBoundingClientRect();
			x += rect.left + frame.clientLeft;
			y += rect.top + frame.clientTop;
			if (frame.getRootNode().elementFromPoint(x, y) !== frame) return null;
			win = frame.ownerDocument.defaultView;
		}
		return { x, y };
	}

	function findPoint(target) {
		let left = 0;
		let top = 0;
		let width;
		let height;
		if (target.isDocument) {
			width = Math.min(target.win.innerWidth, target.root.clientWidth);
			height = Math.min(target.win.innerHeight, target.root.clientHeight);
		} else {
			const root = target.root;
			const rect = root.getBoundingClientRect();
			left = Math.max(0, rect.left + (root.clientLeft || 0));
			top = Math.max(0, rect.top + (root.clientTop || 0));
			width = Math.min(target.win.innerWidth, left + root.clientWidth) - left;
			height = Math.min(target.win.innerHeight, top + root.clientHeight) - top;
		}
		if (width < 1 || height < 1)
			throw new Error("scroll target has no visible area");
		for (const fy of [0.5, 0.25, 0.75]) {
			for (const fx of [0.5, 0.25, 0.75]) {
				const x = left + width * fx;
				const y = top + height * fy;
				if (!plainAt(target, x, y)) continue;
				const point = topPoint(target.win, x, y);
				if (point) return point;
			}
		}
		throw new Error("no plain content to aim wheel at");
	}

	const target = targetOf();
	if (op === "read") {
		if (reveal && !target.isDocument)
			target.root.scrollIntoView({
				block: "nearest",
				inline: "nearest",
				behavior: "instant",
			});
		let metrics = measure(target);
		if (
			!target.isDocument &&
			((deltaX !== 0 && metrics.maxX < 1) || (deltaY !== 0 && metrics.maxY < 1))
		)
			throw new Error("scroll target is not scrollable");
		const point = aim ? findPoint(target) : null;
		if (settle) {
			if (typeof requestAnimationFrame === "function")
				await new Promise((resolve) => {
					requestAnimationFrame(() => requestAnimationFrame(resolve));
					setTimeout(resolve, 500);
				});
			else await new Promise((resolve) => setTimeout(resolve, 0));
			metrics = measure(target);
		}
		return { ...metrics, pointX: point?.x, pointY: point?.y };
	}
	if (op === "scrollTo") {
		const before = measure(target);
		const x = clamp(wantedX === undefined ? before.x : wantedX, 0, before.maxX);
		const y = clamp(wantedY === undefined ? before.y : wantedY, 0, before.maxY);
		if (target.isDocument)
			target.win.scrollTo({ left: x, top: y, behavior: "instant" });
		else if (typeof target.root.scrollTo === "function")
			target.root.scrollTo({ left: x, top: y, behavior: "instant" });
		else {
			target.root.scrollLeft = x;
			target.root.scrollTop = y;
		}
		return measure(target);
	}
	throw new Error(`unknown scroll operation: ${op}`);
}

function isFiniteNumber(value) {
	return typeof value === "number" && Number.isFinite(value);
}

function movePointer(tabId, point) {
	return dispatchMouse(tabId, "mouseMoved", point, {
		button: "none",
		buttons: 0,
	});
}

function dispatchMouse(tabId, type, point, extra) {
	return sendCommand(tabId, "Input.dispatchMouseEvent", {
		type,
		x: point.x,
		y: point.y,
		pointerType: "mouse",
		...extra,
	});
}

/** 目标三选一：ref、selector、x+y。ref 由快照解析，pointer 只收后两种。 */
function classifyTarget(target) {
	const hasRef = typeof target.ref === "string" && target.ref !== "";
	const hasSelector =
		typeof target.selector === "string" && target.selector !== "";
	const wantsPoint = target.x !== undefined || target.y !== undefined;
	if (wantsPoint) requirePoint(target);
	const given = [hasRef, hasSelector, wantsPoint].filter(Boolean).length;
	if (given !== 1)
		throw new Error(
			`bad_args: pass exactly one of ref, selector, or x+y; got ${given}`,
		);
	if (hasRef)
		throw new Error(
			"bad_args: ref is resolved by the snapshot; pass selector or x+y",
		);
	return hasSelector ? "selector" : "point";
}

function requirePoint({ x, y }) {
	if (!isFiniteNumber(x) || !isFiniteNumber(y))
		throw new Error("bad_args: x and y must be finite numbers");
	return { x, y };
}

function requireSteps(name, steps) {
	if (!Number.isInteger(steps) || steps < 1)
		throw new Error(`bad_args: ${name} must be a positive integer`);
}

async function resolvePoint(tabId, kind, target) {
	if (kind === "point") return { x: target.x, y: target.y };
	const { element } = await elementAt(tabId, {
		selector: target.selector,
		scroll: true,
	});
	const rect = element?.rect;
	if (
		!rect ||
		!["x", "y", "width", "height"].every((key) => isFiniteNumber(rect[key]))
	)
		throw new Error(
			`page_error: selector matched no element: ${target.selector}; shadow DOM content needs a ref from the snapshot`,
		);
	return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** 焦点模拟之后等页面变可见的次数与间隔：Chrome 要过一个 tick 才改 visibilityState。 */
const VISIBLE_TRIES = 6;
const VISIBLE_WAIT_MS = 50;

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function visibilityState(tabId) {
	return evaluate(tabId, "document.visibilityState");
}

/** 页面为什么不可见，用来让报错指向人能动手的地方。 */
async function hiddenReason(tabId) {
	const tab = await chrome.tabs.get(tabId).catch(() => undefined);
	if (tab?.active === false) return "it is an inactive tab in its window";
	const win =
		tab?.windowId === undefined
			? undefined
			: await chrome.windows.get(tab.windowId).catch(() => undefined);
	if (win?.state === "minimized") return "its window is minimized";
	if (win?.state === "fullscreen")
		return "its window is behind a full-screen window";
	return "its window is covered by another window";
}

/**
 * 输入前确保页面可见。不可见就开焦点模拟，让页面自报 visible 并接受 CDP 输入；
 * 等一个短窗口仍不可见才报错。整个过程不激活标签，也不抢用户前台。
 */
export async function assertVisible(tabId) {
	const state = await visibilityState(tabId);
	if (state === "visible") return;
	if (state !== "hidden")
		throw new Error(
			`page_error: could not read document.visibilityState for tab ${tabId}`,
		);
	// 设置随调试器会话存在：releaseAll() 或重连后，下一次输入会重新发一次。
	await sendCommand(tabId, "Emulation.setFocusEmulationEnabled", {
		enabled: true,
	});
	for (let attempt = 0; attempt < VISIBLE_TRIES; attempt++) {
		await sleep(VISIBLE_WAIT_MS);
		if ((await visibilityState(tabId)) === "visible") return;
	}
	const reason = await hiddenReason(tabId);
	throw new Error(
		`page_error: tab ${tabId} is hidden because ${reason}; Chrome drops trusted input to hidden pages and focus emulation did not help. Restore the window, then retry`,
	);
}
