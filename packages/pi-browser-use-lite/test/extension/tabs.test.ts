import { afterEach, expect, it, vi } from "vitest";
import { stubTabsChrome, type Tab } from "./tabs-stub.ts";

const { releaseAll } = (await import(
	new URL(
		"../../browser-extension/background/input/debugger.js",
		import.meta.url,
	).href
)) as { releaseAll: () => Promise<void> };

interface TabsModule {
	listTabs: (params: { sessionKey: string }) => Promise<Tab[]>;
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

	const tab = await newTab({ sessionKey: "s1", url: "https://a/" });

	expect(stub.windows.create).toHaveBeenCalledWith({ focused: false });
	expect(stub.tabs.update).toHaveBeenCalledWith(21, { url: "https://a/" });
	expect(stub.store["tabs.windowId.s1"]).toBe(9);
	expect(stub.localStore["tabs.windowId.s1"]).toBe(9);
	expect(stub.tabs.create).not.toHaveBeenCalled();
	expect(tab).toStrictEqual({
		id: 21,
		active: true,
		title: "a",
		url: "https://a/",
	});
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

	await newTab({ sessionKey: "s1", url: "https://b/" });

	// 新标签在自己的窗口里就是活动标签：不可见的标签收不到可信输入。
	expect(stub.tabs.create).toHaveBeenCalledWith({
		windowId: 9,
		url: "https://b/",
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

	await newTab({ sessionKey: "s1", url: "https://c/" });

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

	await newTab({ sessionKey: "s1", url: "https://a/" });
	await newTab({ sessionKey: "s2", url: "https://b/" });

	expect(stub.windows.create).toHaveBeenCalledTimes(2);
	expect(stub.store["tabs.windowId.s1"]).toBe(9);
	expect(stub.store["tabs.windowId.s2"]).toBe(10);
});

it("AC4: 激活标签，并把它的窗口带到前台", async () => {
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
	expect(stub.windows.update).toHaveBeenCalledWith(9, { focused: true });
	expect(tab.id).toBe(5);
});

it("tab.new 指定 timeoutMs 时等加载并返回加载后的标签", async () => {
	const stub = stubTabsChrome({ windowId: 9 });
	stub.tabs.create.mockResolvedValueOnce({ id: 22, windowId: 9 } as Tab);
	stub.tabs.get
		.mockResolvedValueOnce({
			id: 22,
			active: true,
			windowId: 9,
			status: "loading",
			title: "Loading",
			url: "https://b/",
		} as Tab)
		.mockResolvedValueOnce({
			id: 22,
			active: true,
			windowId: 9,
			status: "complete",
			title: "Loaded",
			url: "https://b/",
		} as Tab);

	const opening = newTab({
		sessionKey: "s1",
		url: "https://b/",
		timeoutMs: 1_000,
	});
	await vi.waitFor(() => expect(stub.tabs.get).toHaveBeenCalledTimes(1));
	for (const listener of stub.listeners) listener(22, { status: "complete" });
	const tab = await opening;

	expect(tab).toStrictEqual({
		id: 22,
		active: true,
		title: "Loaded",
		url: "https://b/",
	});
});

it("AC7: navigate 带 initScript 时在导航前注册、完成后移除", async () => {
	const stub = stubTabsChrome();
	const order: string[] = [];
	stub.debugger.sendCommand.mockImplementation(
		async (_target: unknown, method: string) => {
			order.push(method);
			return method === "Page.addScriptToEvaluateOnNewDocument"
				? { identifier: "s1" }
				: {};
		},
	);
	stub.tabs.update.mockImplementation(async () => {
		order.push("update");
		return { id: 5 } as Tab;
	});
	stub.tabs.get.mockResolvedValue({
		id: 5,
		active: false,
		windowId: 9,
		title: "a",
		url: "https://a/",
	} as Tab);

	const first = navigateTab({
		tabId: 5,
		url: "https://a/",
		initScript: "window.x = 1",
		timeoutMs: 15_000,
	});
	await vi.waitFor(() => expect(stub.tabs.update).toHaveBeenCalledTimes(1));
	expect(stub.debugger.sendCommand).toHaveBeenCalledWith(
		{ tabId: 5 },
		"Page.addScriptToEvaluateOnNewDocument",
		{ source: "window.x = 1" },
	);
	for (const listener of stub.listeners) listener(5, { status: "complete" });
	await first;

	expect(order).toStrictEqual([
		"Page.addScriptToEvaluateOnNewDocument",
		"update",
		"Page.removeScriptToEvaluateOnNewDocument",
	]);
	expect(stub.debugger.sendCommand).toHaveBeenCalledWith(
		{ tabId: 5 },
		"Page.removeScriptToEvaluateOnNewDocument",
		{ identifier: "s1" },
	);

	const second = navigateTab({
		tabId: 5,
		url: "https://b/",
		timeoutMs: 15_000,
	});
	await vi.waitFor(() => expect(stub.tabs.update).toHaveBeenCalledTimes(2));
	for (const listener of stub.listeners) listener(5, { status: "complete" });
	await second;

	expect(
		stub.debugger.sendCommand.mock.calls.filter(
			([, method]) => method === "Page.addScriptToEvaluateOnNewDocument",
		),
	).toHaveLength(1);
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

it("init script 的清理失败不覆盖导航的原始错误", async () => {
	const stub = stubTabsChrome();
	stub.debugger.sendCommand.mockImplementation(
		async (_target: unknown, method: string) => {
			if (method === "Page.addScriptToEvaluateOnNewDocument")
				return { identifier: "s1" };
			if (method === "Page.removeScriptToEvaluateOnNewDocument")
				throw new Error("Detached");
			return {};
		},
	);
	stub.tabs.update.mockRejectedValueOnce(new Error("Invalid URL"));

	await expect(
		navigateTab({
			tabId: 5,
			url: "bad://x",
			initScript: "void 0",
			timeoutMs: 40,
		}),
	).rejects.toThrow("Invalid URL");
});

it("调试器已经摘掉时不再发 init script 的清理命令", async () => {
	const stub = stubTabsChrome();
	stub.debugger.sendCommand.mockImplementation(
		async (_target: unknown, method: string) => {
			if (method === "Page.addScriptToEvaluateOnNewDocument") {
				// 命令到期被放弃：调试器先摘掉，导航随后失败。
				await releaseAll();
				return { identifier: "s1" };
			}
			return {};
		},
	);
	stub.tabs.update.mockRejectedValueOnce(new Error("Invalid URL"));

	await expect(
		navigateTab({
			tabId: 5,
			url: "bad://x",
			initScript: "void 0",
			timeoutMs: 40,
		}),
	).rejects.toThrow("Invalid URL");

	expect(
		stub.debugger.sendCommand.mock.calls.filter(
			([, method]) => method === "Page.removeScriptToEvaluateOnNewDocument",
		),
	).toHaveLength(0);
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
