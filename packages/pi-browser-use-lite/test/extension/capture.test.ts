import { afterEach, expect, it, vi } from "vitest";
import {
	type ChromeStub,
	extensionUrl,
	type StubOptions,
	stubChrome,
	uninstallChrome,
} from "./input/chrome-stub.ts";

interface CaptureModule {
	markAction: (tabId: number) => void;
	startCapture: (tabId: number) => Promise<void>;
	onCommitted: (details: { tabId: number; frameId: number }) => Promise<void>;
	listConsole: (
		tabId: number,
		options?: { clear?: boolean },
	) => Promise<{ records: Record<string, unknown>[]; note?: string }>;
	listNetwork: (
		tabId: number,
		options?: {
			clear?: boolean;
			query?: string | string[];
			since?: "action";
			waitForAction?: boolean;
		},
	) => Promise<{ records: Record<string, unknown>[]; note?: string }>;
	networkRequest: (
		tabId: number,
		requestId: string,
	) => Promise<Record<string, unknown>>;
	resetCapture: (tabId: number) => Promise<void>;
	releaseCapture: (tabId: number) => Promise<boolean>;
	releaseWindowCapture: (windowId: number) => Promise<void>;
	resetWindowCapture: (windowId: number) => Promise<void>;
}

/**
 * 每个用例都从干净的模块起：缓冲区与事件订阅都是模块级的，
 * 桩要先立好，模块加载时才订得上这个用例的 chrome.debugger。
 */
async function setup(
	tabId: number,
	options: StubOptions = {},
): Promise<{ stub: ChromeStub; capture: CaptureModule }> {
	const stub = stubChrome({
		...options,
		storage: { "target.tabId.s1": tabId, ...options.storage },
	});
	vi.resetModules();
	const capture = (await import(extensionUrl("capture.js"))) as CaptureModule;
	return { stub, capture };
}

afterEach(() => {
	vi.useRealTimers();
	uninstallChrome();
});

it("动作后的请求按开始顺序，慢响应与旧请求重定向不跨界，清除只清匹配项", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	const request = (requestId: string, url: string, redirect = false) =>
		stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
			requestId,
			request: { url },
			...(redirect && { redirectResponse: { status: 302 } }),
		});
	request("old", "/orders");
	await capture.listNetwork(7);
	expect((await capture.listNetwork(7, { since: "action" })).note).toBeTruthy();
	capture.markAction(7);
	request("old", "/orders/next", true);
	request("new", "/orders/new");
	request("other", "/status");
	stub.emit({ tabId: 7 }, "Network.responseReceived", {
		requestId: "old",
		response: { status: 409 },
	});
	const list = await capture.listNetwork(7, {
		since: "action",
		query: "orders",
		clear: true,
	});
	expect(list.records.map((r) => r.id)).toEqual(["new"]);
	expect((await capture.listNetwork(7)).records.map((r) => r.id)).toEqual([
		"old:redirect:1",
		"old",
		"other",
	]);
	capture.markAction(7);
	expect((await capture.listNetwork(7, { since: "action" })).records).toEqual(
		[],
	);
});

it("动作打开的子页一出现就开抓，用户自己开的标签不碰", async () => {
	const { stub, capture } = await setup(7);
	const attached = () =>
		stub.debugger.attach.mock.calls.map(
			([target]) => (target as { tabId: number }).tabId,
		);
	await capture.startCapture(7);
	stub.emitTabCreated({ id: 8, openerTabId: 7 });
	await vi.waitFor(() => expect(attached()).toEqual([7]));
	capture.markAction(7);
	stub.emitTabCreated({ id: 9 });
	stub.emitTabCreated({ id: 10, openerTabId: 7 });
	await vi.waitFor(() => expect(attached()).toEqual([7, 10]));
});

it("别的命令超时摘掉全部调试器后，重新挂上时要重新开域，否则请求静默丢失", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	const { releaseAll } = (await import(extensionUrl("input/debugger.js"))) as {
		releaseAll: () => Promise<void>;
	};
	await releaseAll();
	await capture.startCapture(7);
	await capture.startCapture(7);
	expect(stub.calls.map((call) => call.method)).toEqual([
		"Runtime.enable",
		"Network.enable",
		"Runtime.enable",
		"Network.enable",
	]);
});

it("AC2: 导航一提交就挂上调试器并开两个域，随后的 console 被记到", async () => {
	const { stub, capture } = await setup(7);

	await capture.onCommitted({ tabId: 7, frameId: 0 });
	stub.emit({ tabId: 7 }, "Runtime.consoleAPICalled", {
		type: "log",
		args: [{ value: "hello" }, { value: 42 }],
		timestamp: 1_000,
	});

	const { records } = await capture.listConsole(7);

	expect(stub.methods).toEqual(["attach", "send", "send"]);
	expect(stub.calls.map((call) => call.method)).toEqual([
		"Runtime.enable",
		"Network.enable",
	]);
	expect(records).toEqual([{ level: "log", text: "hello 42", time: 1_000 }]);
});

it("非主框架的提交不管，非本会话的标签也不挂调试器", async () => {
	const { stub, capture } = await setup(7);

	await capture.onCommitted({ tabId: 7, frameId: 3 });
	await capture.onCommitted({ tabId: 99, frameId: 0 });

	expect(stub.methods).toEqual([]);
});

it("AC3: console 停在 500 条，丢最旧的", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	for (let i = 0; i < 501; i++)
		stub.emit({ tabId: 7 }, "Runtime.consoleAPICalled", {
			type: "log",
			args: [{ value: `line ${i}` }],
			timestamp: i,
		});

	const { records } = await capture.listConsole(7);

	expect(records).toHaveLength(500);
	expect(records[0]).toEqual({ level: "log", text: "line 1", time: 1 });
	expect(records.at(-1)).toEqual({ level: "log", text: "line 500", time: 500 });
});

it("console 的级别按宿主认的名字归一", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	for (const type of ["warning", "error", "info"])
		stub.emit({ tabId: 7 }, "Runtime.consoleAPICalled", {
			type,
			args: [{ value: type }],
			timestamp: 0,
		});

	const levels = (await capture.listConsole(7)).records.map(
		(record) => record.level,
	);

	expect(levels).toEqual(["warn", "error", "info"]);
});

it("AC4: network 列表给摘要，详情记方法、URL、状态、耗时与截断的请求体", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	const body = "x".repeat(200_500);

	stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
		requestId: "r1",
		request: {
			method: "POST",
			url: "https://a/api",
			postData: body,
			headers: { authorization: "secret" },
		},
		timestamp: 10,
	});
	stub.emit({ tabId: 7 }, "Network.responseReceived", {
		requestId: "r1",
		response: { status: 201, headers: { "content-type": "text/plain" } },
		timestamp: 10.1,
	});
	stub.emit({ tabId: 7 }, "Network.loadingFinished", {
		requestId: "r1",
		timestamp: 10.25,
	});

	const [summary] = (await capture.listNetwork(7)).records;

	expect(summary).toMatchObject({
		id: "r1",
		method: "POST",
		url: "https://a/api",
		status: 201,
		durationMs: 250,
	});
	expect(summary).not.toHaveProperty("requestBody");
	expect(summary).not.toHaveProperty("requestBodyTruncated");
	expect(summary).not.toHaveProperty("requestHeaders");
	expect(summary).not.toHaveProperty("responseHeaders");

	const detail = await capture.networkRequest(7, "r1");
	const sent = String(detail?.requestBody ?? "");

	expect(detail).toMatchObject({
		id: "r1",
		method: "POST",
		url: "https://a/api",
		status: 201,
		durationMs: 250,
		requestBodyTruncated: true,
	});
	// 截断说明自身也算在 200,000 字符之内，丢掉的数量与实际切掉的一致。
	const note = sent.match(/\n\[truncated (\d+) chars\]$/);
	const kept = sent.length - (note?.[0].length ?? 0);

	expect(sent.length).toBe(200_000);
	expect(sent.slice(0, kept)).toBe("x".repeat(kept));
	expect(kept + Number(note?.[1])).toBe(200_500);
});

it("重定向的各跳保留各自的状态与耗时，响应体只属于最后一跳", async () => {
	const { stub, capture } = await setup(7, {
		send: (method) =>
			method === "Network.getResponseBody" ? { body: "final" } : {},
	});
	await capture.startCapture(7);
	const source = { tabId: 7 };
	stub.emit(source, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { url: "https://a/start" },
		timestamp: 1,
	});
	stub.emit(source, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { url: "https://a/next" },
		redirectResponse: { status: 302 },
		timestamp: 1.25,
	});
	stub.emit(source, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { url: "https://a/final" },
		redirectResponse: { status: 307 },
		timestamp: 1.75,
	});
	stub.emit(source, "Network.responseReceived", {
		requestId: "r1",
		response: { status: 200 },
	});
	stub.emit(source, "Network.loadingFinished", {
		requestId: "r1",
		timestamp: 2.5,
	});

	const { records } = await capture.listNetwork(7);
	expect(records).toMatchObject([
		{ url: "https://a/start", status: 302, durationMs: 250 },
		{ url: "https://a/next", status: 307, durationMs: 500 },
		{ id: "r1", url: "https://a/final", status: 200, durationMs: 750 },
	]);
	expect(new Set(records.map((record) => record.id)).size).toBe(3);
	expect(
		await capture.networkRequest(7, String(records[0]?.id)),
	).not.toHaveProperty("responseBody");
	expect(await capture.networkRequest(7, "r1")).toMatchObject({
		url: "https://a/final",
		responseBody: "final",
	});
});

it("网络默认隐藏扩展资源，只有明确的协议过滤词能命中它们", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	capture.markAction(7);
	for (const [requestId, url] of [
		["ext", "chrome-extension://private/api.js"],
		["web", "https://a/api?from=chrome-extension://"],
	])
		stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
			requestId,
			request: { url },
			timestamp: 1,
		});
	for (const query of [undefined, "api", ["api", "other"]]) {
		const { records } = await capture.listNetwork(7, {
			query,
			since: "action",
		});
		expect(records.map((r) => r.id)).toEqual(["web"]);
	}
	const { records } = await capture.listNetwork(7, {
		query: "CHROME-EXTENSION://private",
	});
	expect(records.map((r) => r.id)).toEqual(["ext"]);
	await capture.listNetwork(7, { clear: true });
	expect((await storedBuffer(stub, 7)).starts).toEqual({});
});

it("请求收到响应头后仍可失败；失败清起点，不把错误内容或正文塞进摘要", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	const source = { tabId: 7 };
	const requestId = "post";
	stub.emit(source, "Network.requestWillBeSent", {
		requestId,
		request: { method: "POST", url: "https://a/api", postData: "secret" },
		timestamp: 1,
	});
	stub.emit(source, "Network.responseReceived", {
		requestId,
		response: { status: 200 },
	});
	expect((await capture.listNetwork(7)).records[0]).toMatchObject({
		status: 200,
		pending: true,
	});
	stub.emit(source, "Network.loadingFailed", {
		requestId,
		timestamp: 1.25,
		errorText: "private",
	});
	expect((await capture.listNetwork(7)).records).toEqual([
		{
			id: requestId,
			method: "POST",
			url: "https://a/api",
			status: 200,
			failed: true,
			durationMs: 250,
		},
	]);
	await capture.startCapture(7);
	expect((await storedBuffer(stub, 7)).starts).toEqual({});
});

it("动作后的网络观察只等匹配的新请求，长连接和空结果有上限", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	vi.useFakeTimers();
	const source = { tabId: 7 };
	const request = (requestId: string, url: string) =>
		stub.emit(source, "Network.requestWillBeSent", {
			requestId,
			request: { url },
			timestamp: 1,
		});
	request("old", "/api");
	await capture.listNetwork(7);
	capture.markAction(7);
	request("stream", "/stream");
	setTimeout(() => request("new", "/api"), 40);
	setTimeout(() => {
		stub.emit(source, "Network.loadingFinished", {
			requestId: "new",
			timestamp: 1.12,
		});
	}, 120);
	const read = (query: string) =>
		capture.listNetwork(7, { query, since: "action", waitForAction: true });
	const delayed = read("api");
	await vi.advanceTimersByTimeAsync(200);
	expect(vi.getTimerCount()).toBe(0);
	expect((await delayed).records).toMatchObject([
		{ id: "new", durationMs: 120 },
	]);
	const stream = read("stream");
	const miss = read("absent");
	await vi.advanceTimersByTimeAsync(1000);
	expect(vi.getTimerCount()).toBe(0);
	expect((await stream).records).toMatchObject([
		{ id: "stream", pending: true },
	]);
	expect((await miss).records).toEqual([]);
});

it("等待时若开始了新动作，不混入另一批请求", async () => {
	const { capture } = await setup(7);
	await capture.startCapture(7);
	vi.useFakeTimers();
	capture.markAction(7);
	const read = capture.listNetwork(7, { waitForAction: true });
	const rejected = expect(read).rejects.toThrow(/observation changed/);
	await vi.advanceTimersByTimeAsync(10);
	capture.markAction(7);
	await vi.advanceTimersByTimeAsync(100);
	await rejected;
	expect(vi.getTimerCount()).toBe(0);
});

it("网络列表按 URL 子串过滤，query 与 clear 同时只清命中项", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	for (const [id, url] of [
		["r1", "https://a/API/users"],
		["r2", "https://a/static/app.js"],
		["r3", "https://b/api/status"],
	])
		stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
			requestId: id,
			request: { method: "GET", url },
			timestamp: 1,
		});

	expect(
		(await capture.listNetwork(7, { query: "api" })).records.map(
			(record) => record.id,
		),
	).toEqual(["r1", "r3"]);
	expect(
		(await capture.listNetwork(7, { query: "nope" })) as { recent?: unknown[] },
	).toHaveProperty("recent");
	expect(await capture.listNetwork(7, { query: "api" })).not.toHaveProperty(
		"recent",
	);
	expect(await capture.listNetwork(7, { query: "nope" })).toMatchObject({
		records: [],
	});
	expect(
		(await capture.listNetwork(7, { query: ["static", "STATUS"] })).records.map(
			(record) => record.id,
		),
	).toEqual(["r2", "r3"]);
	expect(
		(await capture.listNetwork(7, { query: "api", clear: true })).records.map(
			(record) => record.id,
		),
	).toEqual(["r1", "r3"]);

	const { network, starts } = await storedBuffer(stub, 7);
	expect(network).toEqual([expect.objectContaining({ id: "r2" })]);
	expect(Object.keys(starts)).toEqual(["r2"]);
	expect((await capture.listNetwork(7)).records).toEqual([
		expect.objectContaining({ id: "r2", url: "https://a/static/app.js" }),
	]);
});

it("网络摘要滤掉已存记录的请求体与请求头，详情原样保留", async () => {
	const { capture } = await setup(7, {
		storage: {
			"capture.logs.7": {
				console: [],
				network: [
					{
						id: "r1",
						method: "POST",
						url: "https://a/api",
						status: 200,
						durationMs: 5,
						requestBody: "payload",
						requestBodyTruncated: false,
						responseBody: "answer",
						responseBodyTruncated: false,
						requestHeaders: { authorization: "secret" },
						responseHeaders: { "content-type": "text/plain" },
					},
				],
				starts: {},
			},
		},
	});

	const [summary] = (await capture.listNetwork(7)).records;

	expect(summary).toEqual({
		id: "r1",
		method: "POST",
		url: "https://a/api",
		status: 200,
		durationMs: 5,
	});
	expect(await capture.networkRequest(7, "r1")).toMatchObject({
		requestBody: "payload",
		responseBody: "answer",
		requestHeaders: { authorization: "secret" },
		responseHeaders: { "content-type": "text/plain" },
	});
});

it("AC5: 同一标签再导航一次，上一次的请求还在", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { method: "GET", url: "https://a/first" },
		timestamp: 1,
	});

	await capture.onCommitted({ tabId: 7, frameId: 0 });

	expect(
		(await capture.listNetwork(7)).records.map((record) => record.url),
	).toEqual(["https://a/first"]);
});

it("AC6: clear 只清掉点名的那一类", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Runtime.consoleAPICalled", {
		type: "log",
		args: [{ value: "kept" }],
		timestamp: 1,
	});
	stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { method: "GET", url: "https://a" },
		timestamp: 1,
	});

	const cleared = await capture.listConsole(7, { clear: true });

	expect(cleared.records).toHaveLength(1);
	expect((await capture.listConsole(7)).records).toHaveLength(0);
	expect((await capture.listNetwork(7)).records).toHaveLength(1);
});

it("请求与响应的文本体各自标记是否被裁剪", async () => {
	const { stub, capture } = await setup(7, {
		send: () => ({ body: "y".repeat(200001) }),
	});
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { method: "POST", url: "https://a", postData: "ok" },
		timestamp: 1,
	});
	expect(await capture.networkRequest(7, "r1")).toMatchObject({
		requestBodyTruncated: false,
		responseBodyTruncated: true,
	});
});

it("AC7: 按 requestId 取详情，未知 id 报 bad_args", async () => {
	const { stub, capture } = await setup(7, {
		send: (method) =>
			method === "Network.getResponseBody"
				? { body: '{"ok":true}', base64Encoded: false }
				: {},
	});
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { method: "GET", url: "https://a" },
		timestamp: 1,
	});

	const detail = await capture.networkRequest(7, "r1");

	expect(detail).toMatchObject({
		id: "r1",
		responseBody: '{"ok":true}',
		responseBodyTruncated: false,
	});
	await expect(capture.networkRequest(7, "nope")).rejects.toThrow(
		"bad_args: no request with id nope",
	);
});

it("AC8: 挂不上调试器时导航不受影响，logs 头部说明抓取关了", async () => {
	const { capture } = await setup(7, {
		attachError: new Error("Another debugger is already attached"),
	});

	await expect(
		capture.onCommitted({ tabId: 7, frameId: 0 }),
	).resolves.toBeUndefined();

	const result = await capture.listConsole(7);

	expect(result.records).toEqual([]);
	expect(result.note).toBe(
		"capture is off for this tab: cdp_unavailable: Another debugger is already attached",
	);
});

it("调试器被摘掉以后也算抓取关了", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);

	stub.emitDetach({ tabId: 7 }, "canceled_by_user");

	expect((await capture.listNetwork(7)).note).toBe(
		"capture is off for this tab: canceled_by_user",
	);
});

it("抓取开始前到的调试器事件也留下", async () => {
	const { stub, capture } = await setup(7);

	stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { method: "GET", url: "https://a/early" },
		timestamp: 10,
	});
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Network.loadingFinished", {
		requestId: "r1",
		timestamp: 10.25,
	});

	expect((await capture.listNetwork(7)).records).toEqual([
		expect.objectContaining({ id: "r1", durationMs: 250 }),
	]);
});

it("service worker 回收后缓冲区从存储里回来，耗时照算", async () => {
	const { stub, capture } = await setup(7);
	stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { method: "GET", url: "https://a/survives" },
		timestamp: 10,
	});
	await capture.listNetwork(7);

	vi.resetModules();
	const reloaded = (await import(extensionUrl("capture.js"))) as CaptureModule;
	stub.emit({ tabId: 7 }, "Network.loadingFinished", {
		requestId: "r1",
		timestamp: 10.25,
	});

	expect((await reloaded.listNetwork(7)).records).toEqual([
		expect.objectContaining({ url: "https://a/survives", durationMs: 250 }),
	]);
});

it("worker 回收后重新开域：capturing 不跨 worker", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);

	vi.resetModules();
	const reloaded = (await import(extensionUrl("capture.js"))) as CaptureModule;
	await reloaded.startCapture(7);

	const enables = stub.calls.filter((call) => call.method === "Runtime.enable");
	expect(enables).toHaveLength(2);
});

it("存储写不进时不抛，读的时候说明没在保存", async () => {
	const { stub, capture } = await setup(7, {
		storageError: new Error("QUOTA_BYTES quota exceeded"),
	});

	await expect(capture.startCapture(7)).resolves.toBeUndefined();
	stub.emit({ tabId: 7 }, "Runtime.consoleAPICalled", {
		type: "log",
		args: [{ value: "still here" }],
		timestamp: 1,
	});

	const result = await capture.listConsole(7);

	expect(result.records).toHaveLength(1);
	expect(result.note).toBe(
		"the log buffer is not being saved: QUOTA_BYTES quota exceeded",
	);
});

it("标签关掉后删掉它的缓冲区与存储键", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { method: "GET", url: "https://a/gone" },
		timestamp: 1,
	});
	await capture.listNetwork(7);

	stub.emitTabRemoved(7);

	const readStored = stub.storage.session.get as unknown as (
		key: string,
	) => Promise<Record<string, unknown>>;
	expect(await readStored("capture.logs.7")).toEqual({});
	expect((await capture.listNetwork(7)).records).toEqual([]);
});

/** 从 storage.session 里读回存下来的缓冲区。 */
async function storedBuffer(
	stub: ChromeStub,
	tabId: number,
): Promise<{ network: unknown[]; starts: Record<string, number> }> {
	const readStored = stub.storage.session.get as unknown as (
		key: string,
	) => Promise<
		Record<string, { network: unknown[]; starts: Record<string, number> }>
	>;
	const key = `capture.logs.${tabId}`;
	const buffer = (await readStored(key))[key];
	if (buffer === undefined) throw new Error(`no capture buffer for ${key}`);
	return buffer;
}

it("AC3: network 停在 1,000 条时，起点时间跟着一起淘汰", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	for (let i = 0; i < 1_001; i++)
		stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
			requestId: `r${i}`,
			request: { method: "GET", url: `https://a/${i}` },
			timestamp: i,
		});
	// 再开一次抓取顺手把缓冲区落盘，读到的是刚才那批事件之后的状态。
	await capture.startCapture(7);

	const { network, starts } = await storedBuffer(stub, 7);

	expect(network).toHaveLength(1_000);
	expect(Object.keys(starts)).toHaveLength(1_000);
	expect(starts.r0).toBeUndefined();
	expect(starts.r1).toBe(1);
});

it("请求收尾后起点时间不再留着", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { method: "GET", url: "https://a" },
		timestamp: 10,
	});
	stub.emit({ tabId: 7 }, "Network.loadingFinished", {
		requestId: "r1",
		timestamp: 10.25,
	});
	await capture.startCapture(7);

	const { starts } = await storedBuffer(stub, 7);
	const [record] = (await capture.listNetwork(7)).records;

	expect(starts).toEqual({});
	expect(record).toMatchObject({ id: "r1", durationMs: 250 });
});

it("clear 清掉 network 时也清掉起点时间", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
		requestId: "r1",
		request: { method: "GET", url: "https://a" },
		timestamp: 1,
	});

	await capture.listNetwork(7, { clear: true });
	const { network, starts } = await storedBuffer(stub, 7);

	expect(network).toEqual([]);
	expect(starts).toEqual({});
});

it("AC3: network 停在 1,000 条，丢最旧的", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	for (let i = 0; i < 1_001; i++)
		stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
			requestId: `r${i}`,
			request: { method: "GET", url: `https://a/${i}` },
			timestamp: i,
		});

	const { records } = await capture.listNetwork(7);

	expect(records).toHaveLength(1_000);
	expect(records[0]).toMatchObject({ id: "r1", url: "https://a/1" });
	expect(records.at(-1)).toMatchObject({ id: "r1000" });
});

it("resetCapture 清掉内存与持久化的旧日志，但不动调试器", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Runtime.consoleAPICalled", {
		type: "log",
		args: [{ value: "old" }],
		timestamp: 1,
	});
	expect((await capture.listConsole(7)).records).toHaveLength(1);

	await capture.resetCapture(7);

	expect((await capture.listConsole(7)).records).toEqual([]);
	expect(stub.debugger.detach).not.toHaveBeenCalled();
});

it("releaseCapture 在标签仍被某个会话跟踪时不动日志与调试器", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Runtime.consoleAPICalled", {
		type: "log",
		args: [{ value: "keep" }],
		timestamp: 1,
	});

	expect(await capture.releaseCapture(7)).toBe(false);

	expect((await capture.listConsole(7)).records).toHaveLength(1);
	expect(stub.debugger.detach).not.toHaveBeenCalled();
});

it("releaseCapture 在标签不再被跟踪时清日志并摘掉调试器", async () => {
	const { stub, capture } = await setup(7);
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Runtime.consoleAPICalled", {
		type: "log",
		args: [{ value: "drop" }],
		timestamp: 1,
	});
	expect((await capture.listConsole(7)).records).toHaveLength(1);
	await (
		stub.storage.session.remove as unknown as (key: string) => Promise<void>
	)("target.tabId.s1");

	expect(await capture.releaseCapture(7)).toBe(true);

	expect((await capture.listConsole(7)).records).toEqual([]);
	expect(stub.debugger.detach).toHaveBeenCalledWith({ tabId: 7 });
});

it("releaseCapture 保留接管窗口里不是 target 的标签，释放窗口后才摘掉", async () => {
	const { stub, capture } = await setup(7, {
		storage: { "target.attachedWindow.s1": { windowId: 1 } },
	});

	expect(await capture.releaseCapture(8)).toBe(false);
	expect(stub.debugger.detach).not.toHaveBeenCalled();

	await (
		stub.storage.session.remove as unknown as (key: string) => Promise<void>
	)("target.attachedWindow.s1");

	expect(await capture.releaseCapture(8)).toBe(true);
	expect(stub.debugger.detach).toHaveBeenCalledWith({ tabId: 8 });
});

it("resetWindowCapture 清掉窗口内标签的旧日志但不摘调试器", async () => {
	const { stub, capture } = await setup(7);
	stub.tabs.query.mockResolvedValueOnce([
		{ id: 7, windowId: 1, active: true, title: "", url: "https://a/" },
	]);
	await capture.startCapture(7);
	stub.emit({ tabId: 7 }, "Runtime.consoleAPICalled", {
		type: "log",
		args: [{ value: "old" }],
		timestamp: 1,
	});

	await capture.resetWindowCapture(1);

	expect(stub.tabs.query).toHaveBeenCalledWith({ windowId: 1 });
	expect((await capture.listConsole(7)).records).toEqual([]);
	expect(stub.debugger.detach).not.toHaveBeenCalled();
});

it("releaseWindowCapture 释放窗口里不再受控的标签", async () => {
	const { stub, capture } = await setup(7, {
		storage: { "target.attachedWindow.s1": { windowId: 1 } },
	});
	stub.tabs.query.mockResolvedValueOnce([
		{ id: 7, windowId: 1, active: true, title: "", url: "https://a/" },
		{ id: 8, windowId: 1, active: false, title: "", url: "https://b/" },
	]);
	await capture.startCapture(7);
	await (
		stub.storage.session.remove as unknown as (key: string) => Promise<void>
	)("target.attachedWindow.s1");
	await (
		stub.storage.session.remove as unknown as (key: string) => Promise<void>
	)("target.tabId.s1");

	await capture.releaseWindowCapture(1);

	expect(stub.tabs.query).toHaveBeenCalledWith({ windowId: 1 });
	expect(stub.debugger.detach).toHaveBeenCalledWith({ tabId: 7 });
	expect(stub.debugger.detach).toHaveBeenCalledWith({ tabId: 8 });
});
