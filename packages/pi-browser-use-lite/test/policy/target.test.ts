import { afterEach, expect, it } from "vitest";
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
	}) => Promise<number>;
	targetFor: (params: {
		sessionKey?: string;
		action?: string;
	}) => Promise<number>;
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
	}) => Promise<{ closed: number[]; released?: number }>;
	attachCandidates: (params: {
		sessionKey?: string;
	}) => Promise<Array<{ id: number; title: string; url: string }>>;
	attachUserTab: (params: {
		sessionKey?: string;
		tabId?: number;
		expectedUrl?: string;
	}) => Promise<{
		tab: { id: number; active: boolean; title: string; url: string };
		replaced?: number;
	}>;
	detachUserTab: (params: {
		sessionKey?: string;
	}) => Promise<{ tabId?: number }>;
}

const {
	createTarget,
	targetFor,
	switchTarget,
	closeSessionTab,
	cleanupAutomation,
	attachCandidates,
	attachUserTab,
	detachUserTab,
} = (await import(extensionUrl("target.js"))) as TargetModule;

/**
 * 让桩有状态：窗口与标签真建真关。
 * create 分配递增 id，query 按窗口过滤，get 找不到就抛，remove 关掉标签。
 */
function liveBrowser(stub: TabsChromeStub, initial: Tab[] = []) {
	const open = new Map<number, Tab>(initial.map((tab) => [tab.id, tab]));
	const windows = new Set<number>([1]);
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
	expect(stub.windows.update).toHaveBeenCalledWith(windowId, { focused: true });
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

	expect(await targetFor({ sessionKey: "s1", action: "page.snapshot" })).toBe(
		created,
	);
	expect(stub.store["target.owned.s1"]).toStrictEqual([created]);

	const { closed } = await cleanupAutomation({
		sessionKey: "s1",
		closeOwnTabs: true,
	});

	expect(closed).toStrictEqual([created]);
	expect(open.has(created)).toBe(false);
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

it("attach: 候选只列其他窗口的 HTTP(S) 页面，排除本会话窗口与其他会话的 target", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User A", url: "https://a/" },
		{ id: 6, active: false, windowId: 1, title: "Blank", url: "about:blank" },
	]);
	const own = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	const other = await targetFor({ sessionKey: "s2", action: "page.navigate" });
	open.set(30, {
		id: 30,
		active: false,
		windowId: 1,
		title: "Other session",
		url: "https://other/",
	});
	stub.localStore["target.tabId.s2"] = 30;
	stub.store["target.tabId.s2"] = 30;
	// 未建过窗口的会话也能列出候选。
	open.set(7, {
		id: 7,
		active: false,
		windowId: 1,
		title: "User B",
		url: "http://b/",
	});

	const candidates = await attachCandidates({ sessionKey: "fresh" });

	expect(candidates).toStrictEqual([
		{ id: 5, title: "User A", url: "https://a/" },
		{ id: 7, title: "User B", url: "http://b/" },
	]);
	expect(candidates.some((tab) => tab.id === own)).toBe(false);
	expect(candidates.some((tab) => tab.id === other)).toBe(false);
	expect(candidates.some((tab) => tab.id === 30)).toBe(false);
});

it("attach: 确认后把用户标签设成 target 并记接管，不加入 owned", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
	]);
	const created = await targetFor({
		sessionKey: "s1",
		action: "page.navigate",
	});

	const result = await attachUserTab({
		sessionKey: "s1",
		tabId: 5,
		expectedUrl: "https://user/",
	});

	expect(result).toStrictEqual({
		tab: { id: 5, active: true, title: "User", url: "https://user/" },
	});
	expect(stub.localStore["target.attached.s1"]).toStrictEqual({ tabId: 5 });
	expect(stub.localStore["target.tabId.s1"]).toBe(5);
	expect(stub.localStore["target.owned.s1"]).toStrictEqual([created]);
	expect(await targetFor({ sessionKey: "s1", action: "page.snapshot" })).toBe(
		5,
	);
	expect(open.get(5)?.active).toBe(true);
	expect(stub.tabs.update).not.toHaveBeenCalled();

	// 接管标签在用户自己的窗口里，按窗口校验的 switch 仍不能碰它；close 也必须先 detach。
	await expect(closeSessionTab({ sessionKey: "s1", tabId: 5 })).rejects.toThrow(
		/^bad_args: cannot close attached user tab 5/,
	);
	expect(open.has(5)).toBe(true);
});

it("attach: 地址变化、窗口内标签、非 HTTP(S) 与其他会话标签都拒绝且不写台账", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
		{
			id: 6,
			active: false,
			windowId: 1,
			title: "Javascript",
			url: "javascript:void 0",
		},
	]);
	const own = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	const other = await targetFor({ sessionKey: "s2", action: "page.navigate" });
	const ownTab = open.get(own);
	const otherTab = open.get(other);
	if (ownTab !== undefined) open.set(own, { ...ownTab, url: "https://own/" });
	if (otherTab !== undefined)
		open.set(other, { ...otherTab, url: "https://other/" });
	const cases: Array<[Record<string, unknown>, RegExp]> = [
		[
			{ sessionKey: "s1", tabId: 5, expectedUrl: "https://changed/" },
			/^bad_args: the selected tab changed before attach/,
		],
		[
			{ sessionKey: "s1", tabId: 6, expectedUrl: "javascript:void 0" },
			/^bad_args: only http\(s\) tabs can be attached/,
		],
		[
			{ sessionKey: "s1", tabId: own, expectedUrl: "https://own/" },
			/^bad_args: pick a tab outside this session's automation window/,
		],
		[
			{ sessionKey: "s1", tabId: other, expectedUrl: "https://other/" },
			/^bad_args: tab \d+ is already controlled by a session/,
		],
		[
			{ sessionKey: "s1", tabId: 999, expectedUrl: "https://gone/" },
			/^tab_not_found: tab 999 is no longer open/,
		],
	];

	for (const [params, pattern] of cases)
		await expect(attachUserTab(params)).rejects.toThrow(pattern);

	expect(stub.localStore["target.attached.s1"]).toBeUndefined();
	expect(stub.localStore["target.tabId.s1"]).toBe(own);
	expect(open.has(5)).toBe(true);
	expect(open.has(6)).toBe(true);
});

it("attach: 换接管另一个标签时返回旧标签 id，新标签成为 target", async () => {
	const stub = stubTabsChrome();
	liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "A", url: "https://a/" },
		{ id: 6, active: false, windowId: 1, title: "B", url: "https://b/" },
	]);
	await attachUserTab({
		sessionKey: "s1",
		tabId: 5,
		expectedUrl: "https://a/",
	});

	const result = await attachUserTab({
		sessionKey: "s1",
		tabId: 6,
		expectedUrl: "https://b/",
	});

	expect(result.replaced).toBe(5);
	expect(stub.localStore["target.attached.s1"]).toStrictEqual({ tabId: 6 });
	expect(stub.localStore["target.tabId.s1"]).toBe(6);
});

it("detach: 只清接管与 target，不关用户标签；没接管时是空结果", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
	]);
	await attachUserTab({
		sessionKey: "s1",
		tabId: 5,
		expectedUrl: "https://user/",
	});

	const result = await detachUserTab({ sessionKey: "s1" });

	expect(result).toStrictEqual({ tabId: 5 });
	expect(open.has(5)).toBe(true);
	expect(stub.tabs.remove).not.toHaveBeenCalled();
	expect(stub.store["target.attached.s1"]).toBeUndefined();
	expect(stub.store["target.tabId.s1"]).toBeUndefined();
	await expect(
		targetFor({ sessionKey: "s1", action: "page.snapshot" }),
	).rejects.toThrow(/^no_target: /);
	expect(await detachUserTab({ sessionKey: "s1" })).toStrictEqual({});
});

it("detach: target 已指向本窗口标签时只释放接管，保留 target", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
	]);
	const own = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	await attachUserTab({
		sessionKey: "s1",
		tabId: 5,
		expectedUrl: "https://user/",
	});
	// 本会话窗口里的另一个标签可被 switch 切回，接管仍保留。
	const local = open.get(own);
	if (local !== undefined) open.set(own, { ...local, url: "https://own/" });
	await switchTarget({ sessionKey: "s1", tabId: own });

	// 即使 target 切回本窗口，别的会话也不能再接管同一个用户标签。
	expect(
		(await attachCandidates({ sessionKey: "s2" })).some((tab) => tab.id === 5),
	).toBe(false);
	await expect(
		attachUserTab({
			sessionKey: "s2",
			tabId: 5,
			expectedUrl: "https://user/",
		}),
	).rejects.toThrow(/^bad_args: tab 5 is already controlled by a session/);

	expect(await detachUserTab({ sessionKey: "s1" })).toStrictEqual({ tabId: 5 });
	expect(stub.store["target.attached.s1"]).toBeUndefined();
	expect(stub.store["target.tabId.s1"]).toBe(own);
	expect(open.has(5)).toBe(true);
});

it("createTarget: 用户把接管标签关掉后，新 target 建起来时清掉旧接管记录", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
	]);
	await attachUserTab({
		sessionKey: "s1",
		tabId: 5,
		expectedUrl: "https://user/",
	});
	open.delete(5);

	const created = await createTarget({
		sessionKey: "s1",
		url: "https://new/",
	});

	expect(created).not.toBe(5);
	expect(stub.localStore["target.tabId.s1"]).toBe(created);
	expect(stub.localStore["target.attached.s1"]).toBeUndefined();
});

it("cleanup: 会话结束释放接管标签但永远不关，同时照常关自有标签", async () => {
	const stub = stubTabsChrome();
	const { open } = liveBrowser(stub, [
		{ id: 5, active: true, windowId: 1, title: "User", url: "https://user/" },
	]);
	const own = await targetFor({ sessionKey: "s1", action: "page.navigate" });
	await attachUserTab({
		sessionKey: "s1",
		tabId: 5,
		expectedUrl: "https://user/",
	});

	const result = await cleanupAutomation({
		sessionKey: "s1",
		closeOwnTabs: true,
	});

	expect(result).toStrictEqual({ closed: [own], released: 5 });
	expect(open.has(own)).toBe(false);
	expect(open.has(5)).toBe(true);
	expect(stub.tabs.remove).toHaveBeenCalledWith([own]);
	for (const key of [
		"target.tabId.s1",
		"target.owned.s1",
		"target.attached.s1",
		"tabs.windowId.s1",
	])
		expect(stub.localStore[key]).toBeUndefined();
});
