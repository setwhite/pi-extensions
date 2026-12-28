import { afterEach, expect, it, vi } from "vitest";
import { stubTabsChrome, type Tab } from "./tabs-stub.ts";

interface TabsModule {
	listTabs: (params: { sessionKey: string }) => Promise<Tab[]>;
	travelTab: (params: {
		tabId: number;
		to: string;
		timeoutMs: number;
	}) => Promise<unknown>;
	newTab: (params: {
		sessionKey: string;
		url?: string;
		timeoutMs?: number;
	}) => Promise<Tab>;
	activateTab: (params: { tabId: number }) => Promise<Tab>;
	navigateTab: (params: {
		tabId: number;
		url: string;
		initScript?: string;
		timeoutMs?: number;
	}) => Promise<Tab>;
	closeTab: (params: { tabId: number }) => Promise<{ closed: number }>;
	sessionWindowId: (sessionKey: string) => Promise<number | undefined>;
	forgetSessionWindow: (sessionKey: string) => Promise<void>;
}

/** 扩展侧的 JS 没有类型声明，用文件 URL 动态载入。 */
function extensionUrl(path: string): string {
	return new URL(`../../browser-extension/background/${path}`, import.meta.url)
		.href;
}

const {
	listTabs,
	newTab,
	travelTab,
	activateTab,
	navigateTab,
	closeTab,
	sessionWindowId,
	forgetSessionWindow,
} = (await import(extensionUrl("tabs.js"))) as TabsModule;

afterEach(() => {
	delete (globalThis as { chrome?: unknown }).chrome;
});

it("AC3: tab.list 只返回本会话窗口里的标签", async () => {
	const stub = stubTabsChrome({ windowId: 9 });
	stub.tabs.query.mockResolvedValueOnce([
		{ id: 3, active: true, windowId: 9, title: "a", url: "https://a/" },
		{ id: 4, active: false, windowId: 9, title: "b", url: "https://b/" },
	]);

	const tabs = await listTabs({ sessionKey: "s1" });

	expect(stub.tabs.query).toHaveBeenCalledWith({ windowId: 9 });
	expect(tabs).toStrictEqual([
		{ id: 3, active: true, title: "a", url: "https://a/" },
		{ id: 4, active: false, title: "b", url: "https://b/" },
	]);
});

it("AC3: 还没有会话窗口时 tab.list 返回空", async () => {
	const stub = stubTabsChrome();

	const tabs = await listTabs({ sessionKey: "s1" });

	expect(tabs).toStrictEqual([]);
	expect(stub.tabs.query).not.toHaveBeenCalled();
});

it("后退、前进和刷新各走浏览器自己的历史，没有上一页时说明原因", async () => {
	const stub = stubTabsChrome({ windowId: 9 });
	const goBack = vi.fn(async () => {});
	const reload = vi.fn(async () => {});
	const goForward = vi.fn(async () => {
		throw new Error("Cannot find a next page in history.");
	});
	Object.assign(stub.tabs, { goBack, goForward, reload });
	stub.tabs.get.mockResolvedValue({
		id: 7,
		windowId: 9,
		status: "complete",
		url: "https://a/",
	} as Tab);

	const travel = (to: string) => travelTab({ tabId: 7, to, timeoutMs: 500 });
	expect(await travel("back")).toMatchObject({ id: 7, url: "https://a/" });
	expect(goBack).toHaveBeenCalledWith(7);
	await travel("reload");
	expect(reload).toHaveBeenCalledWith(7);
	await expect(travel("forward")).rejects.toThrow("cannot go forward");
});

it("AC2: 还没有会话窗口时新建窗口，并用它带的标签", async () => {
	const stub = stubTabsChrome();
	stub.windows.create.mockResolvedValueOnce({
		id: 9,
		tabs: [{ id: 21, active: true, windowId: 9 }],
	});
	stub.tabs.get.mockResolvedValueOnce({
		id: 21,
		active: true,
		windowId: 9,
		title: "a",
		url: "https://a/",
	});

	const tab = await newTab({ sessionKey: "s1" });

	expect(stub.windows.create).toHaveBeenCalledWith({ focused: false });
	expect(stub.store["tabs.windowId.s1"]).toBe(9);
	expect(stub.localStore["tabs.windowId.s1"]).toBe(9);
	expect(stub.tabs.create).not.toHaveBeenCalled();
	expect(tab).toMatchObject({ id: 21 });
});

it("AC2: 已有会话窗口时新标签进同一个窗口", async () => {
	const stub = stubTabsChrome({ windowId: 9 });
	stub.tabs.create.mockResolvedValueOnce({ id: 22, windowId: 9 } as Tab);
	stub.tabs.get.mockResolvedValueOnce({
		id: 22,
		active: true,
		windowId: 9,
		title: "b",
		url: "https://b/",
	} as Tab);

	await newTab({ sessionKey: "s1" });

	// 新标签在自己的窗口里就是活动标签：不可见的标签收不到可信输入。
	expect(stub.tabs.create).toHaveBeenCalledWith({
		windowId: 9,
		url: "about:blank",
		active: true,
	});
	expect(stub.windows.create).not.toHaveBeenCalled();
});

it("AC2: 会话窗口被用户关掉后重开一个", async () => {
	const stub = stubTabsChrome({ windowId: 9 });
	stub.windows.get.mockRejectedValueOnce(new Error("No window with id 9"));
	stub.windows.create.mockResolvedValueOnce({
		id: 12,
		tabs: [{ id: 31, active: true, windowId: 12 }],
	});
	stub.tabs.get.mockResolvedValueOnce({
		id: 31,
		active: true,
		windowId: 12,
	} as Tab);

	await newTab({ sessionKey: "s1" });

	expect(stub.windows.create).toHaveBeenCalledTimes(1);
	expect(stub.store["tabs.windowId.s1"]).toBe(12);
});

it("质量: 两个 sessionKey 各用各的窗口", async () => {
	const stub = stubTabsChrome();
	stub.windows.create
		.mockResolvedValueOnce({
			id: 9,
			tabs: [{ id: 41, active: true, windowId: 9 }],
		})
		.mockResolvedValueOnce({
			id: 10,
			tabs: [{ id: 42, active: true, windowId: 10 }],
		});
	stub.tabs.get
		.mockResolvedValueOnce({ id: 41, windowId: 9 } as Tab)
		.mockResolvedValueOnce({ id: 42, windowId: 10 } as Tab);

	await newTab({ sessionKey: "s1" });
	await newTab({ sessionKey: "s2" });

	expect(stub.windows.create).toHaveBeenCalledTimes(2);
	expect(stub.store["tabs.windowId.s1"]).toBe(9);
	expect(stub.store["tabs.windowId.s2"]).toBe(10);
});

it("AC4: 激活标签，不改变窗口焦点", async () => {
	const stub = stubTabsChrome();
	stub.tabs.update.mockResolvedValueOnce({
		id: 5,
		active: true,
		windowId: 9,
		title: "a",
		url: "https://a/",
	} as Tab);

	const tab = await activateTab({ tabId: 5 });

	expect(stub.tabs.update).toHaveBeenCalledWith(5, { active: true });
	expect(stub.windows.update).not.toHaveBeenCalled();
	expect(tab.id).toBe(5);
});

it("AC9: 页面在超时后仍加载不完时报 timeout", async () => {
	vi.useFakeTimers();
	try {
		const stub = stubTabsChrome();
		stub.tabs.update.mockResolvedValue({ id: 9 } as Tab);

		const navigating = navigateTab({
			tabId: 9,
			url: "https://slow/",
			timeoutMs: 100,
		});
		const assertion = expect(navigating).rejects.toThrow("timeout");
		await vi.advanceTimersByTimeAsync(100);
		await assertion;

		expect(stub.tabs.onUpdated.removeListener).toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});

it("质量: tabs.update 抛错后不留下未处理的超时 rejection", async () => {
	vi.useFakeTimers();
	try {
		const stub = stubTabsChrome();
		stub.tabs.update.mockRejectedValueOnce(new Error("Invalid URL"));

		await expect(
			navigateTab({ tabId: 9, url: "bad://x", timeoutMs: 40 }),
		).rejects.toThrow("Invalid URL");

		expect(vi.getTimerCount()).toBe(0);
		expect(stub.tabs.onUpdated.removeListener).toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(50);
	} finally {
		vi.useRealTimers();
	}
});

it("质量: 缺 sessionKey 或超时时抛明确错误", async () => {
	const stub = stubTabsChrome();

	await expect(listTabs({} as { sessionKey: string })).rejects.toThrow(
		"sessionKey is required",
	);
	await expect(newTab({ sessionKey: "" })).rejects.toThrow(
		"sessionKey is required",
	);
	await expect(navigateTab({ tabId: 1, url: "https://a/" })).rejects.toThrow(
		"bad_args: timeoutMs is required",
	);

	expect(stub.tabs.create).not.toHaveBeenCalled();
	expect(stub.windows.create).not.toHaveBeenCalled();
	expect(stub.tabs.update).not.toHaveBeenCalled();
	expect(stub.tabs.onUpdated.addListener).not.toHaveBeenCalled();
});

it("交付物: tab.close 关闭标签", async () => {
	const stub = stubTabsChrome();

	const result = await closeTab({ tabId: 31 });

	expect(stub.tabs.remove).toHaveBeenCalledWith(31);
	expect(result).toStrictEqual({ closed: 31 });
});

it("交付物: 会话结束清掉窗口台账", async () => {
	const stub = stubTabsChrome({ windowId: 9 });

	await forgetSessionWindow("s1");

	expect(await sessionWindowId("s1")).toBeUndefined();
	expect(stub.store["tabs.windowId.s1"]).toBeUndefined();
	expect(stub.localStore["tabs.windowId.s1"]).toBeUndefined();
});

it("tab.list 把接管窗口里的标签加进结果，按窗口分别查询并去重", async () => {
	const stub = stubTabsChrome({ windowId: 9 });
	stub.store["target.attachedWindow.s1"] = { windowId: 3 };
	stub.tabs.query.mockImplementation(async (spec: { windowId?: number }) => {
		if (spec.windowId === 9)
			return [
				{
					id: 3,
					active: true,
					windowId: 9,
					title: "own",
					url: "https://own/",
				},
			];
		if (spec.windowId === 3)
			return [
				{
					id: 5,
					active: true,
					windowId: 3,
					title: "user",
					url: "https://user/",
				},
				{
					id: 6,
					active: false,
					windowId: 3,
					title: "other",
					url: "https://other/",
				},
			];
		return [];
	});

	const tabs = await listTabs({ sessionKey: "s1" });

	expect(stub.tabs.query).toHaveBeenCalledWith({ windowId: 9 });
	expect(stub.tabs.query).toHaveBeenCalledWith({ windowId: 3 });
	expect(tabs).toStrictEqual([
		{ id: 3, active: true, title: "own", url: "https://own/" },
		{ id: 5, active: true, title: "user", url: "https://user/" },
		{ id: 6, active: false, title: "other", url: "https://other/" },
	]);
});

it("tab.list 还没有本会话窗口时也能列出接管窗口里的标签", async () => {
	const stub = stubTabsChrome();
	stub.store["target.attachedWindow.s1"] = { windowId: 3 };
	stub.tabs.query.mockResolvedValueOnce([
		{ id: 5, active: true, windowId: 3, title: "user", url: "https://user/" },
	]);

	const tabs = await listTabs({ sessionKey: "s1" });

	expect(stub.tabs.query).toHaveBeenCalledTimes(1);
	expect(stub.tabs.query).toHaveBeenCalledWith({ windowId: 3 });
	expect(tabs).toStrictEqual([
		{ id: 5, active: true, title: "user", url: "https://user/" },
	]);
});
