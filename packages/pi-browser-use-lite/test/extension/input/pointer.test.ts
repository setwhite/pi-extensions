import { runInNewContext } from "node:vm";
import { afterEach, expect, it } from "vitest";
import { DEFAULTS } from "../../../src/config/index.ts";
import { nth } from "../../helpers/nth.ts";
import {
	type ChromeStub,
	extensionUrl,
	stubChrome,
	uninstallChrome,
} from "./chrome-stub.ts";

interface MouseEvent {
	type: string;
	x: number;
	y: number;
	button?: string;
	buttons?: number;
	deltaY?: number;
}

interface PointerModule {
	click: (target: Record<string, unknown>) => Promise<{ x: number; y: number }>;
	hover: (target: Record<string, unknown>) => Promise<{ x: number; y: number }>;
	drag: (target: Record<string, unknown>) => Promise<unknown>;
	scroll: (target: Record<string, unknown>) => Promise<unknown>;
}

const { click, hover, drag, scroll } = (await import(
	extensionUrl("input/pointer.js")
)) as PointerModule;

const RECT = { x: 10, y: 20, width: 4, height: 8 };
const CENTER = { x: RECT.x + RECT.width / 2, y: RECT.y + RECT.height / 2 };

/** 页面滚动脚本把参数 JSON 附在函数表达式末尾，桩靠它区分 read / scrollTo。 */
function scrollArgsOf(
	expression: unknown,
): Record<string, unknown> | undefined {
	const text = String(expression);
	const start = text.lastIndexOf("})(");
	if (start < 0) return undefined;
	return JSON.parse(text.slice(start + 3, -1)) as Record<string, unknown>;
}

/** 桩的 Runtime.evaluate 应答：可见性（可给序列）、元素中心、视口中心。 */
function stubPointer(
	options: {
		visibility?: string | string[];
		element?: boolean;
		windowState?: string;
		tabActive?: boolean;
	} = {},
): ChromeStub {
	const states = Array.isArray(options.visibility)
		? [...options.visibility]
		: [options.visibility ?? "visible"];
	const nextState = (): string | undefined =>
		states.length > 1 ? states.shift() : states[0];
	const element = options.element ?? true;
	return stubChrome({
		windowState: options.windowState,
		tabActive: options.tabActive,
		evaluate: (expression) => {
			if (expression === "document.visibilityState") {
				const state = nextState();
				return state === "unreadable" ? undefined : state;
			}
			const scroll = scrollArgsOf(expression);
			if (!scroll) return undefined;
			if (scroll.op === "scrollTo")
				return {
					x: Number(scroll.x ?? 0),
					y: Number(scroll.y ?? 0),
					maxX: 400,
					maxY: 1000,
				};
			if (scroll.settle) return { x: 0, y: 300, maxX: 400, maxY: 1000 };
			if (scroll.aim)
				return { x: 0, y: 0, maxX: 400, maxY: 1000, pointX: 400, pointY: 300 };
			return { x: 0, y: 0, maxX: 400, maxY: 1000 };
		},
		executeScript: (spec) => {
			if (!spec.func || !Array.isArray(spec.args))
				return [{ result: undefined }];
			const { args } = nth(spec.args, 0) as { args: Record<string, unknown> };
			const resolved =
				args.selector === "#nope" || !element
					? undefined
					: {
							ref: "e1",
							tag: "a",
							role: "link",
							name: "",
							text: "",
							rect: RECT,
						};
			return [
				{
					result: {
						ok: true,
						value: {
							url: "https://example.test/",
							title: "Test",
							element: resolved,
						},
					},
				},
			];
		},
	});
}

function mouseEvents(stub: ChromeStub): MouseEvent[] {
	return stub.calls
		.filter((call) => call.method === "Input.dispatchMouseEvent")
		.map((call) => call.params as unknown as MouseEvent);
}

afterEach(() => {
	uninstallChrome();
});

it("AC7: 一个定位都没给时抛 bad_args 且不发 CDP", async () => {
	const stub = stubPointer();

	await expect(click({ tabId: 101 })).rejects.toThrow("bad_args");

	expect(stub.debugger.sendCommand).not.toHaveBeenCalled();
});

it("AC7: 同时给 selector 与坐标时抛 bad_args 且不发 CDP", async () => {
	const stub = stubPointer();

	await expect(
		click({ tabId: 102, selector: "#a", x: 1, y: 2 }),
	).rejects.toThrow("bad_args");

	expect(stub.debugger.sendCommand).not.toHaveBeenCalled();
});

it("AC7: 只给 ref 时抛 bad_args，ref 由快照解析", async () => {
	const stub = stubPointer();

	await expect(click({ tabId: 103, ref: "e3" })).rejects.toThrow("bad_args");

	expect(stub.debugger.sendCommand).not.toHaveBeenCalled();
});

it("AC2/AC3: 按 selector 点击落在元素矩形内，事件序为 moved、pressed、released", async () => {
	const stub = stubPointer();

	await click({ tabId: 201, selector: "#submit" });

	const events = mouseEvents(stub);
	expect(events.map((event) => event.type)).toEqual([
		"mouseMoved",
		"mousePressed",
		"mouseReleased",
	]);
	const moved = nth(events, 0);
	const pressed = nth(events, 1);
	const released = nth(events, 2);
	expect(moved).toMatchObject({ x: CENTER.x, y: CENTER.y });
	expect(pressed.x).toBe(moved.x);
	expect(released.y).toBe(moved.y);
	expect(pressed.buttons).toBe(1);
	expect(released.buttons).toBe(0);
});

it("AC2: 按 selector 定位时经快照 inspect 滚入视口并读 rect", async () => {
	const stub = stubPointer();

	await click({ tabId: 206, selector: "#submit" });

	const inspect = stub.scripting.executeScript.mock.calls.find(([spec]) => {
		const args = (spec as { args?: Array<{ op: string; args: object }> }).args;
		return args?.[0]?.op === "inspect";
	})?.[0] as { args: Array<{ args: object }> };
	expect(stub.scripting.executeScript).toHaveBeenCalled();
	expect(nth(inspect.args, 0).args).toMatchObject({
		selector: "#submit",
		scroll: true,
	});
});

it("AC2: 按坐标点击直接使用给定坐标", async () => {
	const stub = stubPointer();

	await click({ tabId: 202, x: 15, y: 25 });

	const events = mouseEvents(stub);
	expect(events.map((event) => event.type)).toEqual([
		"mouseMoved",
		"mousePressed",
		"mouseReleased",
	]);
	expect(events.map((event) => [event.x, event.y])).toEqual([
		[15, 25],
		[15, 25],
		[15, 25],
	]);
});

it("AC4: 目标标签不可见时先开焦点模拟，变可见后照常点击", async () => {
	const stub = stubPointer({ visibility: ["hidden", "visible"] });

	const point = await click({ tabId: 203, selector: "#a" });

	expect(stub.calls).toContainEqual({
		method: "Emulation.setFocusEmulationEnabled",
		params: { enabled: true },
	});
	expect(stub.tabs.update).not.toHaveBeenCalled();
	expect(stub.windows.update).not.toHaveBeenCalled();
	expect(mouseEvents(stub).length).toBeGreaterThan(0);
	expect(point).toEqual(CENTER);
});

it("AC4: 焦点模拟后仍不可见时抛错并说原因，不发鼠标事件", async () => {
	const stub = stubPointer({
		visibility: "hidden",
		tabActive: true,
		windowState: "minimized",
	});

	await expect(click({ tabId: 204, selector: "#a" })).rejects.toThrow(
		"is hidden because its window is minimized",
	);

	expect(mouseEvents(stub)).toHaveLength(0);
	expect(stub.calls).toContainEqual({
		method: "Emulation.setFocusEmulationEnabled",
		params: { enabled: true },
	});
	expect(stub.tabs.update).not.toHaveBeenCalled();
});

it("AC4: 标签不是活动标签时，报错说明是这一点", async () => {
	const stub = stubPointer({ visibility: "hidden" });

	await expect(click({ tabId: 205, selector: "#a" })).rejects.toThrow(
		"is hidden because it is an inactive tab",
	);

	expect(mouseEvents(stub)).toHaveLength(0);
	expect(stub.tabs.update).not.toHaveBeenCalled();
});

it("AC5: dragSteps 为 3 时先移到起点，再发 3 次中间 mouseMoved", async () => {
	const stub = stubPointer();

	await drag({
		tabId: 301,
		from: { x: 10, y: 10 },
		to: { x: 40, y: 40 },
		steps: 3,
	});

	const events = mouseEvents(stub);
	// 按下前先经过起点，靠 :hover 出现的把手才会出现。
	expect(events[0]).toMatchObject({
		type: "mouseMoved",
		x: 10,
		y: 10,
		buttons: 0,
	});
	expect(nth(events, 1).type).toBe("mousePressed");
	expect(events.at(-1)?.type).toBe("mouseReleased");
	const moves = events.filter(
		(event) => event.type === "mouseMoved" && event.buttons === 1,
	);
	expect(moves).toHaveLength(3);
	expect(moves.every((event) => event.button === "left")).toBe(true);
	expect(moves.every((event) => event.buttons === 1)).toBe(true);
	expect(moves.at(-1)).toMatchObject({ x: 40, y: 40 });
});

it("AC5: 默认配置 10 步时 drag 发出 10 次中间 mouseMoved", async () => {
	const stub = stubPointer();

	await drag({
		tabId: 302,
		from: { x: 0, y: 0 },
		to: { x: 100, y: 50 },
		steps: DEFAULTS.input.dragSteps,
	});

	const moves = mouseEvents(stub).filter(
		(event) => event.type === "mouseMoved" && event.buttons === 1,
	);
	expect(moves).toHaveLength(10);
});

it("隐藏页改用 DOM 滚动，未移动时最多试三轮", async () => {
	const stub = stubChrome({
		evaluate: (expr) => {
			if (expr === "document.visibilityState") return "hidden";
			const args = scrollArgsOf(expr);
			if (!args) return undefined;
			return { x: 0, y: 300, maxX: 400, maxY: 1000 };
		},
	});
	await expect(scroll({ tabId: 403, dy: 300, steps: 5 })).rejects.toThrow(
		"did not move",
	);
	expect(
		stub.calls.filter(
			(call) =>
				call.method === "Runtime.evaluate" &&
				scrollArgsOf(call.params.expression)?.op === "scrollTo",
		),
	).toHaveLength(3);
	expect(mouseEvents(stub)).toHaveLength(0);
});

it("可见页滚动后核对实际位移，停稳不足时用一次 scrollTo 补齐", async () => {
	const stub = stubChrome({
		evaluate: (expr) => {
			if (expr === "document.visibilityState") return "visible";
			const args = scrollArgsOf(expr);
			if (!args) return undefined;
			if (args.op === "scrollTo")
				return {
					x: Number(args.x ?? 0),
					y: Number(args.y ?? 0),
					maxX: 400,
					maxY: 1000,
				};
			if (args.settle) return { x: 0, y: 250, maxX: 400, maxY: 1000 };
			if (args.aim)
				return { x: 0, y: 0, maxX: 400, maxY: 1000, pointX: 400, pointY: 300 };
			return { x: 0, y: 0, maxX: 400, maxY: 1000 };
		},
	});

	const result = await scroll({
		tabId: 404,
		dy: 300,
		steps: 2,
		selector: "#feed",
	});

	expect(result).toEqual({ deltaX: 0, deltaY: 300, steps: 2 });
	const topups = stub.calls.filter(
		(call) =>
			call.method === "Runtime.evaluate" &&
			scrollArgsOf(call.params.expression)?.op === "scrollTo",
	);
	expect(topups).toHaveLength(1);
	expect(scrollArgsOf(nth(topups, 0).params.expression)).toMatchObject({
		selector: "#feed",
		x: 0,
		y: 300,
	});
});

it("隐藏页按 ref 滚动容器，返回实际移动量", async () => {
	const stub = stubChrome({
		evaluate: (expr) => {
			if (expr === "document.visibilityState") return "hidden";
			const args = scrollArgsOf(expr);
			if (!args) return undefined;
			if (args.op === "scrollTo")
				return {
					x: Number(args.x ?? 0),
					y: Number(args.y ?? 0),
					maxX: 400,
					maxY: 1000,
				};
			return { x: 0, y: 100, maxX: 400, maxY: 1000 };
		},
	});

	const result = await scroll({
		tabId: 405,
		dy: 300,
		steps: 5,
		ref: "e7",
	});

	expect(result).toEqual({ deltaX: 0, deltaY: 300, steps: 0 });
	expect(mouseEvents(stub)).toHaveLength(0);
});

it("子框内 shadow 容器的滚轮落点计入边框和父框偏移，避开被遮住的中心", async () => {
	const window = {};
	const frame = {
		clientLeft: 2,
		clientTop: 3,
		ownerDocument: { defaultView: window },
		getBoundingClientRect: () => ({ left: 100, top: 200 }),
		getRootNode: () => ({
			elementFromPoint: (x: number) => (x === 162 ? null : frame),
		}),
	};
	const root = {
		clientWidth: 100,
		clientHeight: 80,
		scrollHeight: 500,
		scrollWidth: 100,
		scrollTop: 0,
		scrollLeft: 0,
		getBoundingClientRect: () => ({ left: 10, top: 20 }),
		scrollIntoView: () => {},
		getRootNode: () => ({ elementFromPoint: () => root }),
		ownerDocument: {
			defaultView: { frameElement: frame, innerWidth: 300, innerHeight: 200 },
			elementFromPoint: () => ({ tagName: "HOST" }),
		},
	};
	const stub = stubChrome({
		evaluate: (expression) => {
			if (expression === "document.visibilityState") return "visible";
			if (scrollArgsOf(expression)?.settle)
				return { x: 0, y: 30, maxX: 0, maxY: 420 };
			return runInNewContext(expression, {
				window,
				__piChromeSnapshotPage: { resolve: () => root },
			});
		},
	});
	await scroll({ tabId: 408, ref: "child", dy: 30, steps: 1 });
	expect(mouseEvents(stub)).toMatchObject([
		{ type: "mouseWheel", x: 137, y: 263 },
	]);
});

it("AC6: scrollSteps 为 2 时发出恰好 2 个 mouseWheel 事件", async () => {
	const stub = stubPointer();

	await scroll({ tabId: 401, dx: 0, dy: 300, steps: 2 });

	const wheels = mouseEvents(stub).filter(
		(event) => event.type === "mouseWheel",
	);
	expect(wheels).toHaveLength(2);
	expect(wheels.reduce((sum, event) => sum + (event.deltaY ?? 0), 0)).toBe(300);
	expect(wheels.every((event) => event.x === 400 && event.y === 300)).toBe(
		true,
	);
});

it("AC6: 默认配置 5 步时 scroll 发出 5 个 mouseWheel 事件", async () => {
	const stub = stubPointer();

	await scroll({
		tabId: 402,
		dx: 0,
		dy: 100,
		steps: DEFAULTS.input.scrollSteps,
	});

	const wheels = mouseEvents(stub).filter(
		(event) => event.type === "mouseWheel",
	);
	expect(wheels).toHaveLength(5);
});

it("交付物: hover 只发一次 mouseMoved，落在元素中心", async () => {
	const stub = stubPointer();

	const point = await hover({ tabId: 501, selector: "#menu" });

	expect(mouseEvents(stub).map((event) => event.type)).toEqual(["mouseMoved"]);
	expect(point).toEqual(CENTER);
});

it("质量: 可见性读不到时抛 page_error，不当作可见", async () => {
	const stub = stubPointer({ visibility: "unreadable" });

	await expect(click({ tabId: 602, x: 1, y: 2 })).rejects.toThrow("page_error");

	expect(mouseEvents(stub)).toHaveLength(0);
	expect(stub.tabs.update).not.toHaveBeenCalled();
	expect(
		stub.calls.some(
			(call) => call.method === "Emulation.setFocusEmulationEnabled",
		),
	).toBe(false);
});

it("质量: 非有限坐标抛 bad_args 且不发 CDP", async () => {
	const stub = stubPointer();

	await expect(click({ tabId: 603, x: Number.NaN, y: 2 })).rejects.toThrow(
		"bad_args",
	);
	await expect(
		hover({ tabId: 604, x: 1, y: Number.POSITIVE_INFINITY }),
	).rejects.toThrow("bad_args");

	expect(stub.debugger.sendCommand).not.toHaveBeenCalled();
});

it("质量: selector 匹配不到元素时抛 page_error", async () => {
	const stub = stubPointer({ element: false });

	await expect(click({ tabId: 605, selector: "#nope" })).rejects.toThrow(
		"page_error: selector matched no element: #nope; shadow DOM content needs a ref from the snapshot",
	);

	expect(mouseEvents(stub)).toHaveLength(0);
});
