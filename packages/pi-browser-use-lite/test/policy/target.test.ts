import { afterEach, expect, it, vi } from "vitest";
import { extensionUrl } from "../extension/input/chrome-stub.ts";
import {
	stubTabsChrome,
	type Tab,
	type TabsChromeStub,
} from "../extension/tabs-stub.ts";

interface TargetModule {
	createTarget: (params: {
		sessionKey?: string;
		url?: string;
		timeoutMs?: number;
	}) => Promise<Tab>;
	targetFor: (params: {
		sessionKey?: string;
		action?: string;
	}) => Promise<number>;
	adoptTarget: (params: {
		sessionKey: string;
		tabId: number;
		openerTabId: number;
	}) => Promise<void>;
	switchTarget: (params: {
		sessionKey?: string;
		tabId?: number;
	}) => Promise<Tab>;
	closeSessionTab: (params: {
		sessionKey?: string;
		tabId?: number;
	}) => Promise<{ closed: number }>;
	cleanupAutomation: (params: {
		sessionKey?: string;
		closeOwnTabs?: boolean;
	}) => Promise<{ closed: number[]; releasedWindow?: number }>;
	attachCandidates: (params: {
		sessionKey?: string;
	}) => Promise<
		Array<{ id: number; title: string; url: string; httpTabs: number }>
	>;
	attachUserWindow: (params: {
		sessionKey?: string;
		windowId?: number;
		expectedUrl?: string;
	}) => Promise<{
		windowId: number;
		tab: { id: number; active: boolean; title: string; url: string };
		httpTabs: number;
		replaced?: number;
	}>;
	forgetClosedWindow: (windowId?: number) => Promise<void>;
	isTabControlled: (tabId?: number) => Promise<boolean>;
}

const {
	createTarget,
	adoptTarget,
	targetFor,
	switchTarget,
	closeSessionTab,
	cleanupAutomation,
	attachCandidates,
	attachUserWindow,
	forgetClosedWindow,
	isTabControlled,
} = (await import(extensionUrl("target.js"))) as TargetModule;

/**
 * 让桩有状态：窗口与标签真建真关。
 * create 分配递增 id，query 按窗口过滤，get 找不到就抛，remove 关掉标签。
 */
function liveBrowser(stub: TabsChromeStub, initial: Tab[] = []) {
	const open = new Map<number, Tab>(initial.map((tab) => [tab.id, tab]));
	const windows = new Set<number>([
		1,
		...initial.flatMap((tab) =>
			Number.isInteger(tab.windowId) ? [tab.windowId as number] : [],
		),
	]);
	let nextTab = 100;
	let nextWindow = 500;
	stub.tabs.query.mockImplementation(async (spec: { windowId?: number } = {}) =>
		[...open.values()].filter(
			(tab) => spec.windowId === undefined || tab.windowId === spec.windowId,
		),
	);
	stub.tabs.create.mockImplementation(
		async (spec: { windowId?: number; url?: string; active?: boolean }) => {
			const tab: Tab = {
				id: nextTab++,
				active: spec.active,
				windowId: spec.windowId,
				title: "",
				url: spec.url ?? "",
			};
			open.set(tab.id, tab);
			return tab;
		},
	);
	stub.tabs.get.mockImplementation(async (id: number) => {
		const tab = open.get(id);
		if (tab === undefined) throw new Error(`No tab with id ${id}`);
		return tab;
	});
	stub.tabs.update.mockImplementation(
		async (id: number, changes: { url?: string; active?: boolean } = {}) => {
			const tab = open.get(id);
			if (tab === undefined) throw new Error(`No tab with id ${id}`);
			const next: Tab = { ...tab, ...changes };
			open.set(id, next);
			return next;
		},
	);
	stub.tabs.remove.mockImplementation(async (ids: number | number[]) => {
		for (const id of Array.isArray(ids) ? ids : [ids]) open.delete(id);
	});
	stub.windows.create.mockImplementation(
		async (spec: { url?: string } = {}) => {
			const windowId = nextWindow++;
			windows.add(windowId);
			const tab: Tab = {
				id: nextTab++,
				active: true,
				windowId,
				title: "",
				url: spec.url ?? "about:blank",
			};
			open.set(tab.id, tab);
			return { id: windowId, tabs: [tab] };
		},
	);
	stub.windows.get.mockImplementation(async (id: number) => {
		if (!windows.has(id)) throw new Error(`No window with id ${id}`);
		return { id };
	});
	stub.windows.update.mockImplementation(async (id: number) => ({ id }));
	return { open, windows };
}

afterEach(() => {
	delete (globalThis as { chrome?: unknown }).chrome;
});

it("AC2: 两个 sessionKey 各得一个窗口与一个 target", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub);

	const a = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	const b = await targetFor({ sessionKey: "s2", action: "page.navigate" });

	expect(a).not.toBe(b);
	expect(stub.windows.create).toHaveBeenCalledTimes(2);
	expect(stub.store["target.tabId.s1"]).toBe(a);
	expect(stub.store["target.tabId.s2"]).toBe(b);
	expect(stub.store["target.owned.s1"]).toStrictEqual([a]);
	expect(open.get(a)?.windowId).toBe(stub.store["tabs.windowId.s1"]);
	expect(open.get(b)?.windowId).toBe(stub.store["tabs.windowId.s2"]);
	expect(stub.store["tabs.windowId.s1"]).not.toBe(
		stub.store["tabs.windowId.s2"],
	);
});

it("AC2: 已有 target 时复用，不重复建窗口", async () => {
	const stub = stubTabsChrome();
	liveBrowser(stub);

	const first = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	const second = await targetFor({ sessionKey: "s1", action: "page.click" });

	expect(second).toBe(first);
	expect(stub.windows.create).toHaveBeenCalledTimes(1);
	expect(stub.tabs.create).not.toHaveBeenCalled();
});

it("AC5: 扩展重载后从 storage.local 读回 target 与窗口", async () => {
	const stub = stubTabsChrome();
	liveBrowser(stub);

	const created = await targetFor({
		sessionKey: "s1",
		action: "page.navigate",
	});
	// 扩展重载会清空 storage.session，storage.local 留着。
	for (const key of Object.keys(stub.store)) delete stub.store[key];

	expect(await targetFor({ sessionKey: "s1", action: "page.snapshot" })).toBe(
		created,
	);
	expect(stub.localStore["target.tabId.s1"]).toBe(created);
	expect(stub.localStore["tabs.windowId.s1"]).toBeDefined();
});

it("AC6: 用户关掉 target 后报 no_target 且不静默新建；navigate 才建新的", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub);

	const created = await targetFor({
		sessionKey: "s1",
		action: "page.navigate",
	});
	open.delete(created);
	const windowsBefore = stub.windows.create.mock.calls.length;

	await expect(
		targetFor({ sessionKey: "s1", action: "page.snapshot" }),
	).rejects.toThrow(/^no_target: /);
	expect(stub.windows.create.mock.calls.length).toBe(windowsBefore);

	const recreated = await targetFor({
		sessionKey: "s1",
		action: "page.navigate",
	});
	expect(recreated).not.toBe(created);
	expect(stub.store["target.tabId.s1"]).toBe(recreated);
});

it("迟到的开页不能覆盖已切换的 target，跟随子页也不取得关闭权", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub);
	const sessionKey = "s1";
	const parent = await createTarget({ sessionKey });
	open.set(55, { id: 55, windowId: open.get(parent.id)?.windowId });
	const child = { sessionKey, tabId: 55, openerTabId: parent.id };
	const other = await createTarget({ sessionKey });
	await expect(adoptTarget(child)).rejects.toThrow(/target changed/);
	expect(stub.store["target.tabId.s1"]).toBe(other.id);
	await switchTarget({ sessionKey, tabId: parent.id });
	await adoptTarget(child);
	expect(stub.store["target.tabId.s1"]).toBe(55);
	expect(stub.store["target.owned.s1"]).toEqual([parent.id, other.id]);
	await cleanupAutomation({ sessionKey, closeOwnTabs: true });
	expect([...open.keys()]).toEqual([55]);
});

it("switch 激活本会话窗口的标签并改默认 target，不改 owned", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub);
	const created = await targetFor({
		sessionKey: "s1",
		action: "page.navigate",
	});
	const windowId = stub.store["tabs.windowId.s1"] as number;
	const other: Tab = {
		id: 55,
		active: false,
		windowId,
		title: "b",
		url: "https://b/",
	};
	open.set(other.id, other);

	const activated = await switchTarget({ sessionKey: "s1", tabId: 55 });

	expect(stub.tabs.update).toHaveBeenCalledWith(55, { active: true });
	expect(stub.windows.update).not.toHaveBeenCalled();
	expect(activated.id).toBe(55);
	expect(stub.store["target.tabId.s1"]).toBe(55);
	expect(stub.localStore["target.tabId.s1"]).toBe(55);
	expect(stub.store["target.owned.s1"]).toStrictEqual([created]);
	expect(await targetFor({ sessionKey: "s1", action: "page.snapshot" })).toBe(
		55,
	);
});

it("switch 拒绝不在本会话窗口的标签，不改 target", async () => {
	const stub = stubTabsChrome();
	liveBrowser(stub);
	await targetFor({ sessionKey: "s1", action: "page.navigate" });
	const other = await targetFor({ sessionKey: "s2", action: "page.navigate" });
	const before = stub.store["target.tabId.s1"];

	await expect(
		switchTarget({ sessionKey: "s1", tabId: other }),
	).rejects.toThrow(/^tab_not_found: /);

	expect(stub.store["target.tabId.s1"]).toBe(before);
	expect(stub.tabs.update).not.toHaveBeenCalled();
});

it("close 关掉当前 target 时清掉 target 与 owned，其他会话不受影响", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub);
	const a = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	const b = await targetFor({ sessionKey: "s2", action: "page.navigate" });

	const result = await closeSessionTab({ sessionKey: "s1", tabId: a });

	expect(result).toStrictEqual({ closed: a });
	expect(open.has(a)).toBe(false);
	expect(stub.store["target.tabId.s1"]).toBeUndefined();
	expect(stub.localStore["target.owned.s1"]).toBeUndefined();
	expect(await targetFor({ sessionKey: "s2", action: "page.snapshot" })).toBe(
		b,
	);
});

it("close 非 target 保留 target，跨会话标签拒绝关闭", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub);
	const a = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	const b = await targetFor({ sessionKey: "s2", action: "page.navigate" });
	const windowId = stub.store["tabs.windowId.s1"] as number;
	const other: Tab = {
		id: 55,
		active: false,
		windowId,
		title: "b",
		url: "https://b/",
	};
	open.set(other.id, other);

	await closeSessionTab({ sessionKey: "s1", tabId: 55 });
	expect(stub.store["target.tabId.s1"]).toBe(a);
	expect(stub.store["target.owned.s1"]).toStrictEqual([a]);

	await expect(closeSessionTab({ sessionKey: "s1", tabId: b })).rejects.toThrow(
		/^tab_not_found: /,
	);
	expect(open.has(b)).toBe(true);
});

it("AC8: tab.activate、tab.close、cdp.call 不建也不激活 target", async () => {
	const stub = stubTabsChrome();
	liveBrowser(stub);

	for (const action of ["tab.activate", "tab.close", "cdp.call"])
		await expect(targetFor({ sessionKey: "s1", action })).rejects.toThrow(
			/^no_target: /,
		);

	expect(stub.windows.create).not.toHaveBeenCalled();
	expect(stub.tabs.update).not.toHaveBeenCalled();
});

it("AC3: 清理一个会话，另一个会话的 target 还在", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub);

	const a = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	const b = await targetFor({ sessionKey: "s2", action: "page.navigate" });

	const { closed } = await cleanupAutomation({
		sessionKey: "s1",
		closeOwnTabs: true,
	});

	expect(closed).toStrictEqual([a]);
	expect(open.has(a)).toBe(false);
	expect(open.has(b)).toBe(true);
	expect(await targetFor({ sessionKey: "s2", action: "page.snapshot" })).toBe(
		b,
	);
	expect(
		await targetFor({ sessionKey: "s1", action: "page.snapshot" }).catch(
			(error: Error) => error.message,
		),
	).toMatch(/^no_target: /);
});

it("AC4: 清理只关本会话窗口里的自有标签，不关用户窗口里的标签", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "user", url: "https://user/" },
	]);

	const created = await targetFor({
		sessionKey: "s1",
		action: "page.navigate",
	});

	await cleanupAutomation({ sessionKey: "s1", closeOwnTabs: true });

	expect(open.has(created)).toBe(false);
	expect(open.has(5)).toBe(true);
	expect(stub.tabs.remove).toHaveBeenCalledTimes(1);
	expect(stub.tabs.remove).toHaveBeenCalledWith([created]);
});

it("AC7: closeOwnTabs 为 false 时保留标签，台账清掉", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub);

	const created = await targetFor({
		sessionKey: "s1",
		action: "page.navigate",
	});

	const { closed } = await cleanupAutomation({
		sessionKey: "s1",
		closeOwnTabs: false,
	});

	expect(closed).toStrictEqual([]);
	expect(open.has(created)).toBe(true);
	expect(stub.tabs.remove).not.toHaveBeenCalled();
	for (const key of ["target.tabId.s1", "target.owned.s1", "tabs.windowId.s1"])
		expect(stub.store[key]).toBeUndefined();
	expect(stub.localStore["target.tabId.s1"]).toBeUndefined();
});

it("质量: 清理时 closeOwnTabs 必须显式给", async () => {
	liveBrowser(stubTabsChrome());

	await expect(cleanupAutomation({ sessionKey: "s1" })).rejects.toThrow(
		"closeOwnTabs is required",
	);
});

it("质量: 台账里的标签不在本会话窗口时既不认也不关", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "user", url: "https://user/" },
	]);
	// local 里留着上次的 target id，但本会话的窗口是另一个，5 是用户的标签。
	stub.localStore["target.tabId.s1"] = 5;
	stub.localStore["tabs.windowId.s1"] = 900;
	stub.windows.get.mockImplementation(async (id: number) => ({ id }));

	await expect(
		targetFor({ sessionKey: "s1", action: "page.snapshot" }),
	).rejects.toThrow(/^no_target: /);

	const { closed } = await cleanupAutomation({
		sessionKey: "s1",
		closeOwnTabs: true,
	});

	expect(closed).toStrictEqual([]);
	expect(stub.tabs.remove).not.toHaveBeenCalled();
	expect(open.has(5)).toBe(true);
	expect(stub.localStore["target.tabId.s1"]).toBeUndefined();
});

it("质量: chrome_tab new 走 createTarget，新标签成为 target 并被清理关掉", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub);

	const created = await createTarget({ sessionKey: "s1", url: "https://new/" });

	expect(created.url).toBe("https://new/");
	expect(await targetFor({ sessionKey: "s1", action: "page.snapshot" })).toBe(
		created.id,
	);
	expect(stub.store["target.owned.s1"]).toStrictEqual([created.id]);

	const { closed } = await cleanupAutomation({
		sessionKey: "s1",
		closeOwnTabs: true,
	});

	expect(closed).toStrictEqual([created.id]);
	expect(open.has(created.id)).toBe(false);
});

it("tab.new 等加载超时不算失败：标记 loading，标签已记入台账并可清理", async () => {
	vi.useFakeTimers();
	try {
		const stub = stubTabsChrome();
		const { open } = liveBrowser(stub);

		const creating = createTarget({
			sessionKey: "s1",
			url: "https://slow/",
			timeoutMs: 100,
		});
		const assertion = expect(creating).resolves.toMatchObject({
			url: "https://slow/",
			loading: true,
		});
		await vi.advanceTimersByTimeAsync(0);
		await vi.advanceTimersByTimeAsync(100);
		await assertion;

		const target = stub.store["target.tabId.s1"] as number;
		expect(open.has(target)).toBe(true);
		expect(stub.store["target.owned.s1"]).toStrictEqual([target]);
		const { closed } = await cleanupAutomation({
			sessionKey: "s1",
			closeOwnTabs: true,
		});
		expect(closed).toStrictEqual([target]);
	} finally {
		vi.useRealTimers();
	}
});

it("质量: 缺 sessionKey 或 action 时抛明确错误", async () => {
	liveBrowser(stubTabsChrome());

	await expect(targetFor({ action: "page.click" })).rejects.toThrow(
		"sessionKey is required",
	);
	await expect(targetFor({ sessionKey: "s1" })).rejects.toThrow(
		"action is required",
	);
});

it("attach: 候选只列含 HTTP(S) 标签且不受任何会话控制的窗口", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User A", url: "https://a/" },
		{ id: 6, active: false, windowId: 1, title: "Blank", url: "about:blank" },
		{ id: 7, active: false, windowId: 2, title: "User B", url: "http://b/" },
		{ id: 8, active: true, windowId: 2, title: "User C", url: "https://c/" },
		{ id: 9, active: true, windowId: 3, title: "Attached", url: "https://d/" },
		{ id: 10, active: true, windowId: 4, title: "Dirty", url: "https://e/" },
	]);
	await targetFor({ sessionKey: "s1", action: "page.navigate" });
	await targetFor({ sessionKey: "s2", action: "page.navigate" });
	await attachUserWindow({
		sessionKey: "s2",
		windowId: 3,
		expectedUrl: "https://d/",
	});
	// s2 的 target 被拖进窗口 4：窗口 4 含其他会话控制的标签，整窗排除。
	const targetTab = open.get(9);
	if (targetTab !== undefined) open.set(9, { ...targetTab, windowId: 4 });

	const candidates = await attachCandidates({ sessionKey: "fresh" });

	expect(candidates).toStrictEqual([
		{ id: 1, title: "User A", url: "https://a/", httpTabs: 1 },
		{ id: 2, title: "User C", url: "https://c/", httpTabs: 2 },
	]);
});

it("attach: 确认后把窗口设为本会话接管范围，默认操作活动 HTTP(S) 标签，不加入 owned", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: false, windowId: 1, title: "A", url: "https://a/" },
		{ id: 6, active: true, windowId: 1, title: "B", url: "https://b/" },
	]);
	const created = await targetFor({
		sessionKey: "s1",
		action: "page.navigate",
	});

	const result = await attachUserWindow({
		sessionKey: "s1",
		windowId: 1,
		expectedUrl: "https://b/",
	});

	expect(result).toStrictEqual({
		windowId: 1,
		tab: { id: 6, active: true, title: "B", url: "https://b/" },
		httpTabs: 2,
	});
	expect(stub.localStore["target.attachedWindow.s1"]).toStrictEqual({
		windowId: 1,
	});
	expect(stub.localStore["target.tabId.s1"]).toBe(6);
	expect(stub.localStore["target.owned.s1"]).toStrictEqual([created]);
	expect(await targetFor({ sessionKey: "s1", action: "page.snapshot" })).toBe(
		6,
	);
	// 窗口受控，里面不是 target 的标签也算受控；switch 可以切到它。
	expect(await isTabControlled(5)).toBe(true);
	await switchTarget({ sessionKey: "s1", tabId: 5 });
	expect(stub.tabs.update).toHaveBeenCalledWith(5, { active: true });
	expect(stub.windows.update).not.toHaveBeenCalled();
	expect(stub.store["target.tabId.s1"]).toBe(5);
	// 接管窗口里的用户标签不能关。
	await expect(closeSessionTab({ sessionKey: "s1", tabId: 5 })).rejects.toThrow(
		/^bad_args: cannot close user tab 5 in the attached window/,
	);
	expect(open.has(5)).toBe(true);
	// 本会话自己的标签仍可切回。
	await switchTarget({ sessionKey: "s1", tabId: created });
	expect(await targetFor({ sessionKey: "s1", action: "page.snapshot" })).toBe(
		created,
	);
});

it("attach: 接管窗口的活动标签不是网页时取第一个 HTTP(S) 标签", async () => {
	const stub = stubTabsChrome();
	liveBrowser(stub, [
		{ id: 5, active: false, windowId: 1, title: "A", url: "https://a/" },
		{ id: 6, active: true, windowId: 1, title: "Blank", url: "about:blank" },
	]);

	const result = await attachUserWindow({
		sessionKey: "s1",
		windowId: 1,
		expectedUrl: "https://a/",
	});

	expect(result.tab.id).toBe(5);
	expect(result.httpTabs).toBe(1);
});

it("attach: 地址变化、窗口已关、本会话窗口、已控窗口、无网页窗口与含受控标签的窗口都拒绝", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
		{ id: 6, active: false, windowId: 1, title: "Blank", url: "about:blank" },
		{ id: 7, active: true, windowId: 2, title: "Other", url: "https://other/" },
		{ id: 9, active: true, windowId: 3, title: "Blank", url: "about:blank" },
		{
			id: 10,
			active: true,
			windowId: 4,
			title: "Dirty",
			url: "https://dirty/",
		},
	]);
	const own = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	await targetFor({ sessionKey: "s2", action: "page.navigate" });
	await attachUserWindow({
		sessionKey: "s2",
		windowId: 2,
		expectedUrl: "https://other/",
	});
	// s2 的 target 被拖进窗口 4：窗口 4 含其他会话控制的标签。
	const moved = open.get(7);
	if (moved !== undefined) open.set(7, { ...moved, windowId: 4 });
	const ownTab = open.get(own);
	if (ownTab !== undefined) open.set(own, { ...ownTab, url: "https://own/" });
	const ownWindow = stub.store["tabs.windowId.s1"] as number;
	const cases: Array<[Record<string, unknown>, RegExp]> = [
		[
			{ sessionKey: "s1", windowId: 1, expectedUrl: "https://changed/" },
			/^bad_args: the selected window changed before attach/,
		],
		[
			{ sessionKey: "s1", windowId: 999, expectedUrl: "https://user/" },
			/^tab_not_found: window 999 is no longer open/,
		],
		[
			{ sessionKey: "s1", windowId: ownWindow, expectedUrl: "https://own/" },
			/^bad_args: pick a window outside this session's automation window/,
		],
		[
			{ sessionKey: "s1", windowId: 2, expectedUrl: "https://other/" },
			/^bad_args: window 2 is already controlled by a session/,
		],
		[
			{ sessionKey: "s1", windowId: 3, expectedUrl: "https://blank/" },
			/^bad_args: window has no http\(s\) tabs to attach/,
		],
		[
			{ sessionKey: "s1", windowId: 4, expectedUrl: "https://dirty/" },
			/^bad_args: window 4 contains a tab already controlled by a session/,
		],
		[
			{ sessionKey: "s1", windowId: 1.5, expectedUrl: "https://user/" },
			/^bad_args: windowId must be an integer/,
		],
	];

	for (const [params, pattern] of cases)
		await expect(attachUserWindow(params)).rejects.toThrow(pattern);

	expect(stub.localStore["target.attachedWindow.s1"]).toBeUndefined();
	expect(stub.localStore["target.tabId.s1"]).toBe(own);
	expect(open.has(5)).toBe(true);
	expect(open.has(6)).toBe(true);
});

it("attach: 再次执行接管另一个窗口时返回旧窗口 id，旧窗口标签不再受控，新窗口成为范围", async () => {
	const stub = stubTabsChrome();
	liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "A", url: "https://a/" },
		{ id: 6, active: false, windowId: 2, title: "B", url: "https://b/" },
	]);
	await attachUserWindow({
		sessionKey: "s1",
		windowId: 1,
		expectedUrl: "https://a/",
	});

	const result = await attachUserWindow({
		sessionKey: "s1",
		windowId: 2,
		expectedUrl: "https://b/",
	});

	expect(result.replaced).toBe(1);
	expect(result.windowId).toBe(2);
	expect(result.tab.id).toBe(6);
	expect(stub.localStore["target.attachedWindow.s1"]).toStrictEqual({
		windowId: 2,
	});
	expect(stub.localStore["target.tabId.s1"]).toBe(6);
	expect(await isTabControlled(5)).toBe(false);
	expect(await isTabControlled(6)).toBe(true);
});

it("close: 接管窗口里本会话创建的标签仍可关，用户标签不行", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
	]);
	const own = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	await attachUserWindow({
		sessionKey: "s1",
		windowId: 1,
		expectedUrl: "https://user/",
	});
	// 用户把本会话创建的标签拖进接管窗口。
	const ownTab = open.get(own);
	if (ownTab !== undefined) open.set(own, { ...ownTab, windowId: 1 });

	await closeSessionTab({ sessionKey: "s1", tabId: own });

	expect(open.has(own)).toBe(false);
	await expect(closeSessionTab({ sessionKey: "s1", tabId: 5 })).rejects.toThrow(
		/^bad_args: cannot close user tab 5 in the attached window/,
	);
	expect(open.has(5)).toBe(true);
});

it("createTarget: 用户把接管窗口关掉后，新 target 建起来时清掉旧接管记录", async () => {
	const stub = stubTabsChrome();
	const { open, windows } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
	]);
	await attachUserWindow({
		sessionKey: "s1",
		windowId: 1,
		expectedUrl: "https://user/",
	});
	windows.delete(1);
	open.delete(5);

	const created = await createTarget({
		sessionKey: "s1",
		url: "https://new/",
	});

	expect(created.id).not.toBe(5);
	expect(stub.localStore["target.tabId.s1"]).toBe(created.id);
	expect(stub.localStore["target.attachedWindow.s1"]).toBeUndefined();
});

it("cleanup: 会话结束只释放接管窗口不关用户标签，同时照常关自有标签", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
	]);
	const own = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	await attachUserWindow({
		sessionKey: "s1",
		windowId: 1,
		expectedUrl: "https://user/",
	});

	const result = await cleanupAutomation({
		sessionKey: "s1",
		closeOwnTabs: true,
	});

	expect(result).toStrictEqual({ closed: [own], releasedWindow: 1 });
	expect(open.has(own)).toBe(false);
	expect(open.has(5)).toBe(true);
	expect(stub.tabs.remove).toHaveBeenCalledWith([own]);
	for (const key of [
		"target.tabId.s1",
		"target.owned.s1",
		"target.attachedWindow.s1",
		"tabs.windowId.s1",
	])
		expect(stub.localStore[key]).toBeUndefined();
	expect(await isTabControlled(5)).toBe(false);
});

it("cleanup: closeOwnTabs 为 false 时接管窗口只释放不关任何标签", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
	]);
	const own = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	await attachUserWindow({
		sessionKey: "s1",
		windowId: 1,
		expectedUrl: "https://user/",
	});

	const result = await cleanupAutomation({
		sessionKey: "s1",
		closeOwnTabs: false,
	});

	expect(result).toStrictEqual({ closed: [], releasedWindow: 1 });
	expect(open.has(own)).toBe(true);
	expect(open.has(5)).toBe(true);
	expect(stub.tabs.remove).not.toHaveBeenCalled();
});

it("forgetClosedWindow: 窗口关闭后清掉接管记录与失效的 target", async () => {
	const stub = stubTabsChrome();
	const { open, windows } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
	]);
	await attachUserWindow({
		sessionKey: "s1",
		windowId: 1,
		expectedUrl: "https://user/",
	});
	windows.delete(1);
	open.delete(5);

	await forgetClosedWindow(1);

	expect(stub.store["target.attachedWindow.s1"]).toBeUndefined();
	expect(stub.localStore["target.attachedWindow.s1"]).toBeUndefined();
	expect(stub.store["target.tabId.s1"]).toBeUndefined();
});

it("forgetClosedWindow: target 已切回本会话窗口时只清接管记录", async () => {
	const stub = stubTabsChrome();
	const { open, windows } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
	]);
	const own = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	await attachUserWindow({
		sessionKey: "s1",
		windowId: 1,
		expectedUrl: "https://user/",
	});
	await switchTarget({ sessionKey: "s1", tabId: own });
	windows.delete(1);
	open.delete(5);

	await forgetClosedWindow(1);

	expect(stub.store["target.attachedWindow.s1"]).toBeUndefined();
	expect(stub.store["target.tabId.s1"]).toBe(own);
	expect(await targetFor({ sessionKey: "s1", action: "page.snapshot" })).toBe(
		own,
	);
});
