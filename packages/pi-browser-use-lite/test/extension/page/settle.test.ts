import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	extensionUrl,
	stubChrome,
	uninstallChrome,
} from "../input/chrome-stub.ts";

/** 页面规模由用例控制；`gone` 表示标签已关。 */
async function setup() {
	const page = { mark: "complete:10:100", broken: false, gone: false };
	const stub = stubChrome({
		send(method) {
			if (method !== "Runtime.evaluate") return {};
			if (page.broken) throw new Error("Execution context was destroyed");
			return { result: { value: page.mark } };
		},
	});
	stub.tabs.get.mockImplementation(async (id: number) => {
		if (page.gone) throw new Error("No tab with id");
		return { id };
	});
	vi.resetModules();
	const capture = await import(extensionUrl("capture.js"));
	const { settle } = await import(extensionUrl("page/settle.js"));
	await capture.startCapture(7);
	const request = (requestId: string, type: string) =>
		stub.emit({ tabId: 7 }, "Network.requestWillBeSent", {
			requestId,
			type,
			request: { url: "/api" },
		});
	const finish = (requestId: string) =>
		stub.emit({ tabId: 7 }, "Network.loadingFinished", { requestId });
	const run = async (ms: number, timeoutMs = 5000) => {
		let result: { waitedMs: number } | undefined;
		void settle(7, { timeoutMs }).then((value: { waitedMs: number }) => {
			result = value;
		});
		await vi.advanceTimersByTimeAsync(ms);
		return result;
	};
	return { stub, page, request, finish, run };
}

beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
	uninstallChrome();
});

it("静止的页面很快返回", async () => {
	const { run } = await setup();
	expect((await run(400))?.waitedMs).toBeLessThanOrEqual(300);
});

it("接口在途时即使 DOM 不动也继续等，回来后再等渲染", async () => {
	const { page, request, finish, run } = await setup();
	request("r1", "Fetch");
	setTimeout(() => finish("r1"), 700);
	setTimeout(() => {
		page.mark = "complete:80:900";
	}, 750);
	const result = await run(1500);
	expect(result?.waitedMs).toBeGreaterThanOrEqual(900);
	expect(result?.waitedMs).toBeLessThanOrEqual(1200);
});

it("图片请求不算，长轮询和不停变化的页面到上限也正常返回", async () => {
	const quiet = await setup();
	quiet.request("img", "Image");
	expect((await quiet.run(400))?.waitedMs).toBeLessThanOrEqual(300);

	const poll = await setup();
	poll.request("poll", "Fetch");
	const waited = (await poll.run(6000, 10_000))?.waitedMs;
	expect(waited).toBeGreaterThanOrEqual(3000);
	expect(waited).toBeLessThanOrEqual(3500);

	const busy = await setup();
	let n = 0;
	const ticker = setInterval(() => {
		busy.page.mark = `complete:${n++}`;
	}, 50);
	expect((await busy.run(1100, 1000))?.waitedMs).toBe(1000);
	clearInterval(ticker);
});

it("响应已到但页面不读正文的请求，不会一直算在途", async () => {
	const { request, stub, run } = await setup();
	request("r1", "Fetch");
	stub.emit({ tabId: 7 }, "Network.responseReceived", {
		requestId: "r1",
		response: { status: 200 },
	});
	expect((await run(1500))?.waitedMs).toBeLessThanOrEqual(900);
});

it("换文档时读不到就继续等，标签关了立刻返回", async () => {
	const { page, run } = await setup();
	page.broken = true;
	setTimeout(() => {
		page.broken = false;
	}, 500);
	expect((await run(1000))?.waitedMs).toBeGreaterThanOrEqual(700);
	page.broken = true;
	page.gone = true;
	expect((await run(50))?.waitedMs).toBe(0);
});
