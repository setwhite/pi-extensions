import { afterEach, expect, it, vi } from "vitest";
import { ACTION_NAMES } from "../../src/protocol/index.ts";
import { nth } from "../helpers/nth.ts";
import { stubChrome, uninstallChrome } from "./input/chrome-stub.ts";

interface DispatchModule {
	routes: Map<
		string,
		((params?: Record<string, unknown>) => unknown) | undefined
	>;
	dispatch: (
		action: string,
		params?: Record<string, unknown>,
	) => Promise<unknown>;
}

/** 扩展侧的 JS 没有类型声明，用文件 URL 动态载入。 */
function extensionUrl(path: string): string {
	return new URL(`../../browser-extension/background/${path}`, import.meta.url)
		.href;
}

/** 接线测试只关心「谁被调用、收到什么」，所以被接的模块全部换成桩。 */
const modules = [
	"capture.js",
	"tabs.js",
	"target.js",
	"page/snapshot.js",
	"page/screenshot.js",
	"page/evaluate.js",
	"page/waitFor.js",
	"input/debugger.js",
	"input/pointer.js",
	"input/keyboard.js",
	"input/upload.js",
] as const;

vi.mock(extensionUrl("tabs.js"), () => ({
	listTabs: vi.fn(async () => [{ id: 7 }]),
	activateTab: vi.fn(async () => ({ id: 7 })),
	navigateTab: vi.fn(async () => ({ id: 7, url: "https://a" })),
	waitForTabLoad: vi.fn(async (tabId) => ({
		id: tabId,
		active: true,
		title: "Loaded",
		url: "https://loaded",
	})),
	closeTab: vi.fn(async () => ({ closed: 7 })),
}));

vi.mock(extensionUrl("capture.js"), () => ({
	startCapture: vi.fn(async () => {}),
	markAction: vi.fn(),
	listConsole: vi.fn(async () => ({ records: [{ level: "log" }] })),
	listNetwork: vi.fn(async () => ({ records: [{ id: "r1" }] })),
	networkRequest: vi.fn(async () => ({ id: "r1", responseBody: "body" })),
	releaseWindowCapture: vi.fn(async () => {}),
	resetWindowCapture: vi.fn(async () => {}),
}));

vi.mock(extensionUrl("target.js"), () => ({
	createTarget: vi.fn(async () => ({
		id: 21,
		active: true,
		title: "",
		url: "https://a",
	})),
	adoptTarget: vi.fn(async () => {}),
	targetFor: vi.fn(async () => 7),
	switchTarget: vi.fn(async () => ({ id: 9 })),
	closeSessionTab: vi.fn(async () => ({ closed: 9 })),
	currentTarget: vi.fn(async () => 7),
	cleanupAutomation: vi.fn(async () => ({ closed: [7] })),
	attachCandidates: vi.fn(async () => [
		{ id: 5, title: "User", url: "https://user/", httpTabs: 2 },
	]),
	attachUserWindow: vi.fn(async () => ({
		windowId: 5,
		tab: { id: 8, active: true, title: "User", url: "https://user/" },
		httpTabs: 2,
	})),
}));

vi.mock(extensionUrl("page/waitFor.js"), () => ({
	waitFor: vi.fn(async () => ({ waitedMs: 250 })),
}));

vi.mock(extensionUrl("page/snapshot.js"), () => ({
	collectPage: vi.fn(async () => ({ elements: [] })),
	snapshotFromPayload: vi.fn(async () => ({ mode: "refs" })),
	snapshotPage: vi.fn(async () => ({ mode: "refs", url: "https://a" })),
	elementAt: vi.fn(async () => ({
		url: "https://a",
		element: { rect: { x: 10, y: 20, width: 30, height: 40 } },
	})),
	markBaseline: vi.fn(async () => undefined),
	changesSince: vi.fn(async () => ({ added: 1, removed: 2, updated: 3 })),
}));

vi.mock(extensionUrl("page/screenshot.js"), () => ({
	screenshotPage: vi.fn(async () => ({ format: "png", images: [] })),
}));

vi.mock(extensionUrl("page/evaluate.js"), () => ({
	evaluatePage: vi.fn(async () => ({ value: 42 })),
}));

vi.mock(extensionUrl("input/debugger.js"), () => ({
	sendCommand: vi.fn(async () => ({ ok: 1 })),
}));

vi.mock(extensionUrl("input/pointer.js"), () => ({
	click: vi.fn(async () => ({ x: 1, y: 2 })),
	hover: vi.fn(async () => ({ x: 1, y: 2 })),
	drag: vi.fn(async () => ({ from: { x: 1, y: 2 }, to: { x: 3, y: 4 } })),
	scroll: vi.fn(async () => ({ deltaX: 0, deltaY: 100 })),
}));

vi.mock(extensionUrl("input/keyboard.js"), () => ({
	press: vi.fn(async () => ({ key: "Enter" })),
	requireKey: vi.fn(),
	type: vi.fn(async () => ({ length: 5, mode: "keys" })),
	fill: vi.fn(async () => ({ filled: ["#q"] })),
}));

vi.mock(extensionUrl("input/upload.js"), () => ({
	upload: vi.fn(async () => ({ uploaded: ["/tmp/a"] })),
}));

const { routes, dispatch } = (await import(
	extensionUrl("dispatch.js")
)) as DispatchModule;

/** 被接的模块。断言调用参数时从这里取 vi.fn。 */
async function moduleOf(path: (typeof modules)[number]) {
	return (await import(extensionUrl(path))) as Record<
		string,
		ReturnType<typeof vi.fn>
	>;
}

afterEach(() => {
	vi.useRealTimers();
	uninstallChrome();
	vi.clearAllMocks();
});

it("AC2: 未知动作抛 Unknown action", async () => {
	await expect(dispatch("page.tap")).rejects.toThrow(
		"Unknown action: page.tap",
	);
});

it("AC2: 原型链上的名字也当未知动作", async () => {
	for (const action of [
		"toString",
		"constructor",
		"hasOwnProperty",
		"__proto__",
	])
		await expect(dispatch(action)).rejects.toThrow(`Unknown action: ${action}`);
});

it("AC2: 24 条动作都接上了", () => {
	expect([...routes.keys()].sort()).toStrictEqual([...ACTION_NAMES].sort());
});

it("Vivaldi 手动测试在执行前拒绝 Edge、未知浏览器和换掉的轮询者", async () => {
	const stub = stubChrome({ version: "0.1.0" });
	const { dispatch } = (await import(
		extensionUrl("dispatch.js")
	)) as DispatchModule;
	const probe = { port: 17319 };
	const fetch = vi.fn().mockResolvedValue(new Response(crypto.randomUUID()));
	vi.stubGlobal("fetch", fetch);
	vi.stubGlobal("navigator", { userAgent: "Chromium" });
	try {
		await expect(dispatch("test.vivaldi")).rejects.toThrow("Vivaldi");
		expect(fetch).not.toHaveBeenCalled();
		vi.stubGlobal("navigator", { userAgent: "Edg/140" });
		await expect(dispatch("test.vivaldi", probe)).rejects.toThrow("Vivaldi");
		expect(fetch).not.toHaveBeenCalled();
		vi.stubGlobal("navigator", { userAgent: "Chromium" });
		const client = await dispatch("test.vivaldi", probe);
		expect(client).toEqual(expect.any(String));
		const action = "tab.version";
		await expect(dispatch("test.vivaldi", { action })).rejects.toThrow(
			"Vivaldi",
		);
		await expect(
			dispatch("test.vivaldi", { action, client: "another" }),
		).rejects.toThrow("Vivaldi");
		expect(stub.runtime.getManifest).not.toHaveBeenCalled();
		await expect(dispatch("test.vivaldi", { action, client })).resolves.toEqual(
			{ extensionVersion: "0.1.0" },
		);
	} finally {
		vi.unstubAllGlobals();
	}
});

it("tab.version 报出清单版本", async () => {
	stubChrome({ version: "0.1.0" });

	expect(await dispatch("tab.version")).toEqual({ extensionVersion: "0.1.0" });
});

it("AC7: automation.cleanup 走 cleanupAutomation", async () => {
	const target = await moduleOf("target.js");

	const result = await dispatch("automation.cleanup", {
		sessionKey: "s1",
		closeOwnTabs: false,
	});

	expect(target.cleanupAutomation).toHaveBeenCalledWith({
		sessionKey: "s1",
		closeOwnTabs: false,
	});
	expect(result).toEqual({ closed: [7] });
});

it("cleanup: 释放了接管窗口时一起清窗口日志与调试器，不把内部字段放进结果", async () => {
	const target = await moduleOf("target.js");
	const capture = await moduleOf("capture.js");
	target.cleanupAutomation?.mockResolvedValueOnce({
		closed: [7],
		releasedWindow: 11,
	});

	const result = await dispatch("automation.cleanup", {
		sessionKey: "s1",
		closeOwnTabs: true,
	});

	expect(capture.releaseWindowCapture).toHaveBeenCalledWith(11);
	expect(result).toStrictEqual({ closed: [7] });
});

it("window.candidates 返回候选窗口信封", async () => {
	const target = await moduleOf("target.js");

	const result = await dispatch("window.candidates", { sessionKey: "s1" });

	expect(target.attachCandidates).toHaveBeenCalledWith({ sessionKey: "s1" });
	expect(result).toEqual({
		windows: [{ id: 5, title: "User", url: "https://user/", httpTabs: 2 }],
	});
});

it("window.attach 换窗口时释放旧窗口日志与调试器，重新接管时清窗口日志，回接管结果", async () => {
	const target = await moduleOf("target.js");
	const capture = await moduleOf("capture.js");
	const attached = { id: 8, active: true, title: "User", url: "https://user/" };
	target.attachUserWindow?.mockResolvedValueOnce({
		windowId: 5,
		tab: attached,
		httpTabs: 2,
		replaced: 3,
	});

	const result = await dispatch("window.attach", {
		sessionKey: "s1",
		windowId: 5,
		expectedUrl: "https://user/",
	});

	expect(target.attachUserWindow).toHaveBeenCalledWith({
		sessionKey: "s1",
		windowId: 5,
		expectedUrl: "https://user/",
	});
	expect(capture.releaseWindowCapture).toHaveBeenCalledWith(3);
	expect(capture.resetWindowCapture).toHaveBeenCalledWith(5);
	expect(result).toStrictEqual({ windowId: 5, tab: attached, httpTabs: 2 });
});

it("window.attach 首次接管时不清别人的日志，但要清待接管窗口的旧日志", async () => {
	const target = await moduleOf("target.js");
	const capture = await moduleOf("capture.js");
	const attached = { id: 8, active: true, title: "User", url: "https://user/" };
	target.attachUserWindow?.mockResolvedValueOnce({
		windowId: 5,
		tab: attached,
		httpTabs: 2,
	});

	await dispatch("window.attach", {
		sessionKey: "s1",
		windowId: 5,
		expectedUrl: "https://user/",
	});

	expect(capture.releaseWindowCapture).not.toHaveBeenCalled();
	expect(capture.resetWindowCapture).toHaveBeenCalledWith(5);
});

it("AC8: tab.new 走 createTarget，回标签 id", async () => {
	const target = await moduleOf("target.js");

	const result = await dispatch("tab.new", {
		sessionKey: "s1",
		url: "https://a",
	});

	expect(target.createTarget).toHaveBeenCalledWith({
		sessionKey: "s1",
		url: "https://a",
		timeoutMs: undefined,
	});
	expect(result).toEqual({
		id: 21,
		active: true,
		title: "",
		url: "https://a",
	});
});

it("tab.list 把 tabs 包进信封", async () => {
	const tabs = await moduleOf("tabs.js");

	expect(await dispatch("tab.list", { sessionKey: "s1" })).toEqual({
		tabs: [{ id: 7 }],
		targetId: 7,
	});
	expect(tabs.listTabs).toHaveBeenCalledWith({ sessionKey: "s1" });
});

it("AC3: 不带 tabId 时按 targetFor 取 target", async () => {
	const target = await moduleOf("target.js");
	const snapshot = await moduleOf("page/snapshot.js");

	await dispatch("page.snapshot", {
		sessionKey: "s1",
		mode: "text",
		maxElements: 80,
		textChars: 4000,
	});

	expect(target.targetFor).toHaveBeenCalledWith({
		sessionKey: "s1",
		action: "page.snapshot",
	});
	expect(snapshot.snapshotPage).toHaveBeenCalledWith({
		tabId: 7,
		mode: "text",
		query: undefined,
		ref: undefined,
		selector: undefined,
		maxElements: 80,
		textChars: 4000,
	});
});

it("AC3: tabId 不是整数时报错，退回会话 target 会作用到别的标签", async () => {
	const target = await moduleOf("target.js");

	await expect(
		dispatch("page.snapshot", { sessionKey: "s1", tabId: "9" }),
	).rejects.toThrow("bad_args: tabId must be an integer, got 9");
	expect(target.targetFor).not.toHaveBeenCalled();
});

it("AC3: 带 tabId 时不问 target", async () => {
	const target = await moduleOf("target.js");
	const snapshot = await moduleOf("page/snapshot.js");

	await dispatch("page.snapshot", {
		maxElements: 80,
		textChars: 4000,
		tabId: 9,
	});

	expect(target.targetFor).not.toHaveBeenCalled();
	expect(snapshot.snapshotPage).toHaveBeenCalledWith(
		expect.objectContaining({ tabId: 9 }),
	);
});

it("AC4: navigate 把 initScript 与超时原样转给 tabs", async () => {
	const tabs = await moduleOf("tabs.js");

	await dispatch("page.navigate", {
		sessionKey: "s1",
		url: "https://a",
		initScript: "void 0",
		timeoutMs: 17_000,
	});

	expect(tabs.navigateTab).toHaveBeenCalledWith(
		expect.objectContaining({
			tabId: 7,
			url: "https://a",
			initScript: "void 0",
			timeoutMs: 17_000,
		}),
	);
});

it("AC4: ref 换成坐标再交给 pointer，pointer 从不见 ref", async () => {
	stubChrome();
	const pointer = await moduleOf("input/pointer.js");
	const snapshot = await moduleOf("page/snapshot.js");

	await dispatch("page.click", { sessionKey: "s1", ref: "e12" });

	// 折叠线外的元素要先滚进视口，否则点到的坐标在视口外。
	expect(snapshot.elementAt).toHaveBeenCalledWith(7, {
		ref: "e12",
		scroll: true,
	});
	expect(pointer.click).toHaveBeenCalledWith({
		tabId: 7,
		x: 25,
		y: 40,
		verify: expect.any(Function),
	});
});

it("AC4: fill 给 ref 字段挂上 locator，点击前才换坐标", async () => {
	stubChrome();
	const keyboard = await moduleOf("input/keyboard.js");

	await dispatch("page.fill", {
		sessionKey: "s1",
		fields: [{ ref: "e1", value: "pi" }],
	});

	const [call] = nth((keyboard.fill as ReturnType<typeof vi.fn>).mock.calls, 0);
	const field = nth(
		call.fields as Array<{
			ref: string;
			value: string;
			locate: () => Promise<{ x: number; y: number }>;
		}>,
		0,
	);
	expect(field).toMatchObject({ ref: "e1", value: "pi" });
	// 解析会滚动页面，所以它必须在每次点击前发生，不能提前批量做完。
	expect(await field.locate()).toEqual({
		x: 25,
		y: 40,
		verify: expect.any(Function),
	});
});

it("AC4: selector 与坐标直接透传", async () => {
	const pointer = await moduleOf("input/pointer.js");

	await dispatch("page.hover", { sessionKey: "s1", selector: "#go" });

	expect(pointer.hover).toHaveBeenCalledWith({
		tabId: 7,
		selector: "#go",
		x: undefined,
		y: undefined,
	});
});

it("AC4: type 带 key 时补一次按键", async () => {
	stubChrome();
	const keyboard = await moduleOf("input/keyboard.js");

	const result = await dispatch("page.type", {
		sessionKey: "s1",
		text: "hello",
		replace: true,
		per_char: true,
		key: "Enter",
	});

	expect(keyboard.type).toHaveBeenCalledWith({
		tabId: 7,
		text: "hello",
		replace: true,
		perCharacter: true,
	});
	expect(keyboard.press).toHaveBeenCalledWith({ tabId: 7, key: "Enter" });
	expect(result).toMatchObject({
		changed: { added: 1, removed: 2, updated: 3 },
	});
});

it("page.type 拒绝旧 press 参数", async () => {
	stubChrome();
	const keyboard = await moduleOf("input/keyboard.js");

	await expect(
		dispatch("page.type", {
			sessionKey: "s1",
			text: "hello",
			press: "Enter",
		}),
	).rejects.toThrow("bad_args: page.type uses key, not press");
	expect(keyboard.type).not.toHaveBeenCalled();
	expect(keyboard.press).not.toHaveBeenCalled();
});

it("AC4: page.type 与 page.key 的 ref 和 click 一样换成元素中心坐标", async () => {
	stubChrome();
	const snapshot = await moduleOf("page/snapshot.js");
	const keyboard = await moduleOf("input/keyboard.js");

	await dispatch("page.type", {
		sessionKey: "s1",
		ref: "e12",
		text: "hi",
		key: "Enter",
	});

	expect(snapshot.elementAt).toHaveBeenCalledWith(7, {
		ref: "e12",
		scroll: true,
	});
	expect(keyboard.type).toHaveBeenCalledWith({
		tabId: 7,
		text: "hi",
		replace: undefined,
		perCharacter: undefined,
		verify: expect.any(Function),
		x: 25,
		y: 40,
	});
	expect(keyboard.press).toHaveBeenCalledWith({ tabId: 7, key: "Enter" });

	await dispatch("page.key", { sessionKey: "s1", ref: "e12", key: "Enter" });

	expect(keyboard.press).toHaveBeenLastCalledWith({
		tabId: 7,
		key: "Enter",
		verify: expect.any(Function),
		x: 25,
		y: 40,
	});
});

it("AC4: page.type 与 page.key 的 selector 和坐标直接透传", async () => {
	stubChrome();
	const keyboard = await moduleOf("input/keyboard.js");

	await dispatch("page.type", {
		sessionKey: "s1",
		selector: "#email",
		text: "hi",
	});
	await dispatch("page.key", {
		sessionKey: "s1",
		x: 12,
		y: 34,
		key: "Enter",
	});

	expect(keyboard.type).toHaveBeenCalledWith({
		tabId: 7,
		text: "hi",
		replace: undefined,
		perCharacter: undefined,
		selector: "#email",
		x: undefined,
		y: undefined,
	});
	expect(keyboard.press).toHaveBeenCalledWith({
		tabId: 7,
		key: "Enter",
		selector: undefined,
		x: 12,
		y: 34,
	});
});

it("AC5: 交互类动作拍基线再报变更量", async () => {
	const snapshot = await moduleOf("page/snapshot.js");
	const order: string[] = [];
	(snapshot.markBaseline as ReturnType<typeof vi.fn>).mockImplementationOnce(
		async () => {
			order.push("baseline");
		},
	);
	const pointer = await moduleOf("input/pointer.js");
	(pointer.scroll as ReturnType<typeof vi.fn>).mockImplementationOnce(
		async () => {
			order.push("scroll");
			return {};
		},
	);

	const result = await dispatch("page.scroll", { sessionKey: "s1", dy: 300 });

	expect(order).toStrictEqual(["baseline", "scroll"]);
	expect(result).toEqual({ changed: { added: 1, removed: 2, updated: 3 } });
});

it("AC5: 非交互类动作不算变更量", async () => {
	const snapshot = await moduleOf("page/snapshot.js");

	const result = await dispatch("page.evaluate", { sessionKey: "s1", js: "1" });

	expect(snapshot.markBaseline).not.toHaveBeenCalled();
	expect(result).toEqual({ value: 42 });
});

it("AC9: cdp.call 走 sendCommand，结果包成 result", async () => {
	const debuggerModule = await moduleOf("input/debugger.js");

	const result = await dispatch("cdp.call", {
		sessionKey: "s1",
		method: "Page.enable",
		params: { a: 1 },
	});

	expect(debuggerModule.sendCommand).toHaveBeenCalledWith(7, "Page.enable", {
		a: 1,
	});
	expect(result).toEqual({ result: { ok: 1 } });
});

it("AC9: cdp_unavailable 原样抛，不吞也不换类别", async () => {
	const debuggerModule = await moduleOf("input/debugger.js");
	(
		debuggerModule.sendCommand as ReturnType<typeof vi.fn>
	).mockRejectedValueOnce(
		new Error("cdp_unavailable: cannot attach to this tab"),
	);

	await expect(
		dispatch("cdp.call", { sessionKey: "s1", method: "Page.enable" }),
	).rejects.toThrow("cdp_unavailable: cannot attach to this tab");
});

it("AC6: 模块的报错原样上抛，不包信封", async () => {
	const target = await moduleOf("target.js");
	(target.switchTarget as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
		new Error("bad_args: tabId must be an integer"),
	);

	await expect(
		dispatch("tab.activate", { sessionKey: "s1", tabId: "x" }),
	).rejects.toThrow("bad_args: tabId must be an integer");
});

it("screenshot 转发 format 与 fullPage", async () => {
	const screenshot = await moduleOf("page/screenshot.js");

	await dispatch("page.screenshot", {
		sessionKey: "s1",
		format: "jpeg",
		fullPage: true,
	});

	expect(screenshot.screenshotPage).toHaveBeenCalledWith({
		tabId: 7,
		format: "jpeg",
		fullPage: true,
	});
});

it("upload 转发路径与超时", async () => {
	const upload = await moduleOf("input/upload.js");

	await dispatch("page.upload", {
		sessionKey: "s1",
		paths: ["/tmp/a"],
		timeoutMs: 30_000,
	});

	expect(upload.upload).toHaveBeenCalledWith({
		tabId: 7,
		paths: ["/tmp/a"],
		timeoutMs: 30_000,
	});
});

it("AC4: 其余动作的参数按 wire 表转发", async () => {
	stubChrome();
	const keyboard = await moduleOf("input/keyboard.js");
	const pointer = await moduleOf("input/pointer.js");
	const target = await moduleOf("target.js");
	const snapshot = await moduleOf("page/snapshot.js");

	await dispatch("page.fill", { sessionKey: "s1", fields: [{ ref: "e1" }] });
	await dispatch("page.key", { sessionKey: "s1", key: "Ctrl+A" });
	await dispatch("page.drag", {
		sessionKey: "s1",
		from: { x: 1, y: 2 },
		to: { selector: "#drop" },
		steps: 10,
	});
	await dispatch("tab.activate", { sessionKey: "s1", tabId: 9 });
	await dispatch("tab.close", { sessionKey: "s1", tabId: 9 });
	await dispatch("page.inspect", { sessionKey: "s1", ref: "e12" });

	expect(keyboard.fill).toHaveBeenCalledWith({
		tabId: 7,
		fields: [{ ref: "e1", locate: expect.any(Function) }],
	});
	expect(keyboard.press).toHaveBeenCalledWith({ tabId: 7, key: "Ctrl+A" });
	expect(pointer.drag).toHaveBeenCalledWith({
		tabId: 7,
		from: { selector: undefined, x: 1, y: 2 },
		to: { selector: "#drop", x: undefined, y: undefined },
		steps: 10,
	});
	expect(target.switchTarget).toHaveBeenCalledWith({
		sessionKey: "s1",
		tabId: 9,
	});
	expect(target.closeSessionTab).toHaveBeenCalledWith({
		sessionKey: "s1",
		tabId: 9,
	});
	expect(snapshot.elementAt).toHaveBeenCalledWith(7, {
		ref: "e12",
		selector: undefined,
	});
});

it("AC8: tab.new 之后同一会话的 page.snapshot 只问 target，不再建标签", async () => {
	const target = await moduleOf("target.js");

	await dispatch("tab.new", {
		sessionKey: "s1",
		url: "https://a",
	});
	await dispatch("page.snapshot", {
		sessionKey: "s1",
		maxElements: 80,
		textChars: 4000,
	});

	expect(target.createTarget).toHaveBeenCalledTimes(1);
	expect(target.targetFor).toHaveBeenCalledWith(
		expect.objectContaining({ sessionKey: "s1", action: "page.snapshot" }),
	);
});

it("AC10: 三条日志动作各走 capture.js 的一个函数", async () => {
	const capture = await moduleOf("capture.js");

	expect(
		await dispatch("page.console.list", { sessionKey: "s1", clear: true }),
	).toEqual({ records: [{ level: "log" }] });
	expect(await dispatch("page.network.list", { sessionKey: "s1" })).toEqual({
		records: [{ id: "r1" }],
	});
	expect(
		await dispatch("page.network.get", { sessionKey: "s1", requestId: "r1" }),
	).toEqual({ id: "r1", responseBody: "body" });

	expect(capture.listConsole).toHaveBeenCalledWith(7, { clear: true });
	expect(capture.listNetwork).toHaveBeenCalledWith(7, { clear: false });
	expect(capture.networkRequest).toHaveBeenCalledWith(7, "r1");
});

const parentTab = { id: 7, windowId: 1 };
const childTab = { id: 8, windowId: 1, openerTabId: 7 };
const follow = {
	sessionKey: "s1",
	ref: "e1",
	waitForOpened: true,
	openedTimeoutMs: 15_000,
};

it("AC9: 唯一能确认来源的子标签会等加载、报回来并成为目标", async () => {
	const target = await moduleOf("target.js");
	const tabs = await moduleOf("tabs.js");
	const stub = stubChrome();
	stub.tabs.query
		.mockResolvedValueOnce([parentTab])
		.mockResolvedValueOnce([parentTab, childTab])
		.mockResolvedValue([
			parentTab,
			{ ...childTab, active: true, title: "Loaded", url: "https://loaded" },
		]);

	const result = (await dispatch("page.click", {
		sessionKey: "s1",
		ref: "e1",
		openedTimeoutMs: 15_000,
	})) as { opened?: unknown; adopted?: unknown; changed?: unknown };

	expect(tabs.waitForTabLoad).toHaveBeenCalledWith(8, 15_000);
	expect(target.adoptTarget).toHaveBeenCalledWith({
		sessionKey: "s1",
		openerTabId: 7,
		tabId: 8,
	});
	expect(result.adopted).toBe(8);
	expect(result).not.toHaveProperty("changed");
	expect(result.opened).toEqual([
		{
			id: 8,
			active: true,
			title: "Loaded",
			url: "https://loaded",
		},
	]);
});

it("延迟 400ms 开页：不跟随无关活动页，不重复点击", async () => {
	vi.useFakeTimers();
	const stub = stubChrome();
	const pointer = await moduleOf("input/pointer.js");
	const target = await moduleOf("target.js");
	const start = Date.now();
	const other = { id: 9, active: true, windowId: 1, openerTabId: 3 };
	stub.tabs.query.mockImplementation(async () => {
		const elapsed = Date.now() - start;
		if (elapsed >= 400) return [parentTab, other, childTab];
		return elapsed ? [parentTab, other] : [parentTab];
	});
	const result = dispatch("page.click", follow);
	await vi.advanceTimersByTimeAsync(399);
	expect(target.adoptTarget).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(201);
	await expect(result).resolves.toMatchObject({
		adopted: 8,
		opened: [{ id: 8 }],
	});
	expect(pointer.click).toHaveBeenCalledTimes(1);
	expect(target.adoptTarget).toHaveBeenCalledTimes(1);
	expect(stub.tabs.update).not.toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
});

it("没有子页时等待有界，不报动作失败", async () => {
	vi.useFakeTimers();
	const stub = stubChrome();
	stub.tabs.query.mockResolvedValue([parentTab]);
	const result = dispatch("page.key", { ...follow, key: "Enter" });
	await vi.advanceTimersByTimeAsync(1000);
	expect(vi.getTimerCount()).toBe(0);
	await expect(result).resolves.toMatchObject({
		note: expect.stringContaining("target unchanged"),
		changed: expect.anything(),
	});
	expect(stub.tabs.query.mock.calls.length).toBeLessThanOrEqual(6);
	expect((await moduleOf("input/keyboard.js")).press).toHaveBeenCalledTimes(1);
});

it("来源不明、多个子页或加载期间又开一页，都不按 active 猜 target", async () => {
	const target = await moduleOf("target.js");
	const tabs = await moduleOf("tabs.js");
	const other = { id: 9, active: true, windowId: 1 };
	const both = [childTab, { ...other, openerTabId: 7 }];
	for (const added of [[other], both, [childTab]]) {
		const stub = stubChrome();
		stub.tabs.query
			.mockResolvedValueOnce([parentTab])
			.mockResolvedValueOnce([parentTab, ...added])
			.mockResolvedValue([parentTab, ...both]);
		const result = await dispatch("page.click", {
			sessionKey: "s1",
			ref: "e1",
			openedTimeoutMs: 15000,
		});
		expect(result).not.toHaveProperty("adopted");
		expect(result).toMatchObject({ note: expect.stringContaining("target") });
		expect(stub.tabs.update).not.toHaveBeenCalled();
	}
	expect(target.adoptTarget).not.toHaveBeenCalled();
	expect(tabs.waitForTabLoad).toHaveBeenCalledTimes(1);
});

it("已存在的子页不算新开；来源标签离开后不跟随，观察失败不重放", async () => {
	const stub = stubChrome();
	const target = await moduleOf("target.js");
	const pointer = await moduleOf("input/pointer.js");
	const input = { sessionKey: "s1", ref: "e1" };
	stub.tabs.query.mockResolvedValue([parentTab, childTab]);
	expect(await dispatch("page.click", input)).not.toHaveProperty("opened");
	stub.tabs.query
		.mockResolvedValueOnce([parentTab])
		.mockResolvedValueOnce([childTab]);
	await expect(dispatch("page.click", input)).resolves.toMatchObject({
		note: expect.stringContaining("source tab left"),
		changed: expect.anything(),
	});
	expect(target.adoptTarget).not.toHaveBeenCalled();
	expect(pointer.click).toHaveBeenCalledTimes(2);
});

it("AC9: 没有新标签时结果里不带 opened", async () => {
	stubChrome();

	const result = (await dispatch("page.click", {
		sessionKey: "s1",
		ref: "e1",
	})) as Record<string, unknown>;

	expect(result).not.toHaveProperty("opened");
	expect(result).toHaveProperty("changed");
});

it("AC11: 带标签的动作先开日志抓取，tab.list 不碰调试器", async () => {
	stubChrome();
	const capture = await moduleOf("capture.js");

	await dispatch("page.click", { sessionKey: "s1", ref: "e1" });
	await dispatch("tab.list", { sessionKey: "s1" });

	expect(capture.startCapture).toHaveBeenCalledTimes(1);
	expect(capture.startCapture).toHaveBeenCalledWith(7);
});

it("AC6: page.waitFor 走 waitFor，参数原样转发", async () => {
	const waitModule = await moduleOf("page/waitFor.js");

	const result = await dispatch("page.waitFor", {
		sessionKey: "s1",
		kind: "selector",
		value: "#go",
		timeoutMs: 1_000,
	});

	expect(waitModule.waitFor).toHaveBeenCalledWith({
		tabId: 7,
		kind: "selector",
		value: "#go",
		timeoutMs: 1_000,
	});
	expect(result).toEqual({ waitedMs: 250 });
});

it("后置变更量因导航失败时只丢变更行，不把动作判成失败", async () => {
	stubChrome();
	const snapshot = await moduleOf("page/snapshot.js");
	(snapshot.changesSince as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
		new Error(
			"Execution context was destroyed, most likely because of a navigation.",
		),
	);

	const result = await dispatch("page.click", { sessionKey: "s1", ref: "e1" });

	expect(result).toStrictEqual({ x: 1, y: 2 });
});

it("动作后复用同一份采集结果计算变更量和快照", async () => {
	stubChrome();
	const page = await moduleOf("page/snapshot.js");
	const snapshot = { mode: "refs", maxElements: 10, textChars: 500 };
	const result = await dispatch("page.click", {
		sessionKey: "s1",
		ref: "e1",
		snapshot,
	});
	expect(page.collectPage).toHaveBeenCalledTimes(1);
	expect(page.changesSince).toHaveBeenCalledWith(7, undefined, {
		elements: [],
	});
	expect(page.snapshotFromPayload).toHaveBeenCalledWith(
		7,
		{ elements: [] },
		snapshot,
	);
	expect(result).toMatchObject({
		snapshot: { mode: "refs" },
		changed: { added: 1 },
	});
});

it("后置变更量失败不掩盖动作成功", async () => {
	stubChrome();
	const snapshot = await moduleOf("page/snapshot.js");
	(snapshot.changesSince as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
		new Error("page_error: boom"),
	);

	await expect(
		dispatch("page.click", { sessionKey: "s1", ref: "e1" }),
	).resolves.toMatchObject({ x: 1, y: 2, snapshotError: "page_error: boom" });
});

it("page.type 的键名认不出时，在定位和输入之前就报错", async () => {
	stubChrome();
	const { requireKey, type } = await moduleOf("input/keyboard.js");
	const { elementAt } = await moduleOf("page/snapshot.js");
	type?.mockClear();
	elementAt?.mockClear();
	requireKey?.mockImplementationOnce(() => {
		throw new Error("bad_args: unknown key: Entr");
	});
	await expect(
		dispatch("page.type", { ref: "e1", text: "abc", key: "Entr" }),
	).rejects.toThrow("bad_args: unknown key: Entr");
	expect(elementAt).not.toHaveBeenCalled();
	expect(type).not.toHaveBeenCalled();
});
