import { once } from "node:events";
import net from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import type { Bridge } from "../../src/bridge/index.ts";
import { DEFAULT_HOLD_MS } from "../../src/protocol/index.ts";
import { startBridge as openBridge } from "./start.ts";

const bridges: Bridge[] = [];

async function startBridge(holdMs?: number): Promise<Bridge> {
	const bridge = await openBridge({ holdMs });
	bridges.push(bridge);
	return bridge;
}

interface NextBody {
	type: "command" | "none";
	command?: {
		id: string;
		action: string;
		params?: Record<string, unknown>;
		remainingMs?: number;
	};
}

interface StatusBody {
	mode: string;
	connected: boolean;
	url: string;
	queuedCommands: number;
	pendingCommands: number;
}

function next(bridge: Bridge, signal?: AbortSignal): Promise<NextBody> {
	return fetch(`${bridge.url}/next`, { signal }).then(
		(response) => response.json() as Promise<NextBody>,
	);
}

function status(bridge: Bridge): Promise<StatusBody> {
	return fetch(`${bridge.url}/status`).then(
		(response) => response.json() as Promise<StatusBody>,
	);
}

function postResult(bridge: Bridge, body: unknown): Promise<Response> {
	return fetch(`${bridge.url}/result`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

afterEach(async () => {
	vi.restoreAllMocks();
	for (const bridge of bridges.splice(0)) await bridge.stop();
});

/** 睡眠。用真实定时器，别被下面那组 spy 认成桥的等待定时器。 */
function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

it("AC2: 无命令时，挂起时长用满后返回 type none", async () => {
	const bridge = await startBridge(50);
	const startedAt = Date.now();
	const body = await next(bridge);

	expect(body).toStrictEqual({ type: "none" });
	// Windows 的定时器可能提前几毫秒触发，下界留出余量。
	expect(Date.now() - startedAt).toBeGreaterThanOrEqual(30);
});

it("AC3: 先有命令时 /next 立刻返回该命令", async () => {
	const bridge = await startBridge(5_000);
	bridge.send("tab.list").catch(() => {});

	const startedAt = Date.now();
	const body = await next(bridge);

	expect(body.type).toBe("command");
	expect(body.command?.action).toBe("tab.list");
	expect(typeof body.command?.id).toBe("string");
	// 命令自带时限：扩展据此放弃卡住的这条，不必由桥干等。
	expect(body.command?.remainingMs).toBeGreaterThan(29_000);
	expect(body.command?.remainingMs).toBeLessThanOrEqual(30_000);
	expect(Date.now() - startedAt).toBeLessThan(1_000);
});

it("AC4: /result 未知 id 回 404，已知 id 让命令的 Promise 以结果 resolve", async () => {
	const bridge = await startBridge(5_000);
	const unknown = await postResult(bridge, {
		id: "no-such-command",
		ok: true,
		result: 1,
	});
	expect(unknown.status).toBe(404);

	const pending = bridge.send("page.evaluate", { js: "1+1" });
	const { command } = await next(bridge);
	const known = await postResult(bridge, {
		id: command?.id,
		ok: true,
		result: 2,
	});

	expect(known.status).toBe(200);
	await expect(pending).resolves.toBe(2);
});

it("AC5: /status 报 mode 为 server", async () => {
	const bridge = await startBridge(10);
	expect((await status(bridge)).mode).toBe("server");
});

it("AC6: 两条命令按到达顺序各投递一条，不合并", async () => {
	const bridge = await startBridge(5_000);
	bridge.send("tab.list").catch(() => {});
	bridge.send("page.snapshot", { mode: "refs" }).catch(() => {});

	const first = await next(bridge);
	const second = await next(bridge);

	expect(first.command?.action).toBe("tab.list");
	expect(second.command?.action).toBe("page.snapshot");
	expect(first.command?.id).not.toBe(second.command?.id);
});

it("AC7: 从未轮询时 connected 为 false，轮询过一次后为 true", async () => {
	const bridge = await startBridge(10);
	expect((await status(bridge)).connected).toBe(false);

	await next(bridge);
	expect((await status(bridge)).connected).toBe(true);
});

it("AC9: 首次轮询宽限只等从未见过的扩展，期限到就返回未连接", async () => {
	const bridge = await startBridge(10);
	const started = Date.now();
	const result = await bridge.waitForFirstPoll(80);

	expect(result.connected).toBe(false);
	expect(result.lastSeenAt).toBeUndefined();
	// Windows 的定时器可能提前几毫秒触发，下界留出余量。
	expect(Date.now() - started).toBeGreaterThanOrEqual(55);
});

it("AC9: 扩展在宽限内轮询后返回已连接", async () => {
	const bridge = await startBridge(10);
	const waiting = bridge.waitForFirstPoll(1_000);
	await sleep(30);
	await next(bridge);
	const result = await waiting;

	expect(result.connected).toBe(true);
	expect(result.lastSeenAt).toBeDefined();
});

it("AC9: 见过但过期的扩展立即返回，不白等", async () => {
	const bridge = await startBridge(10);
	await next(bridge);
	const realNow = Date.now();
	const now = vi.spyOn(Date, "now").mockReturnValue(realNow + 6 * 60_000);
	const started = Date.now();
	const result = await bridge.waitForFirstPoll(5_000);

	expect(result.connected).toBe(false);
	expect(result.lastSeenAt).toBeDefined();
	expect(Date.now() - started).toBe(0);
	now.mockRestore();
});

it("停服断开还在传下一条请求的 keep-alive 连接", async () => {
	const bridge = await startBridge();
	const socket = net.connect(Number(new URL(bridge.url).port), "127.0.0.1");
	try {
		await once(socket, "connect");
		socket.write(
			"GET /status HTTP/1.1\r\nHost: localhost\r\n\r\nPOST /command HTTP/1.1\r\nHost: localhost\r\nContent-Length: 100\r\n\r\n{",
		);
		await once(socket, "data");
		const closed = once(socket, "close", { signal: AbortSignal.timeout(1500) });
		await Promise.all([bridge.stop(), closed]);
	} finally {
		socket.destroy();
	}
});

it("停服后 status 报 stopped，send 立刻被拒", async () => {
	const bridge = await startBridge(10);
	await bridge.stop();

	expect(bridge.status().mode).toBe("stopped");
	await expect(bridge.send("tab.list")).rejects.toThrow("not running");
});

it("长轮询断线后不留下等待用的定时器", async () => {
	const bridge = await startBridge(60_000);
	const set = vi.spyOn(globalThis, "setTimeout");
	const clear = vi.spyOn(globalThis, "clearTimeout");
	const controller = new AbortController();
	const request = next(bridge, controller.signal).catch(() => undefined);

	await sleep(100);
	controller.abort();
	await request;
	await sleep(100);

	const armed = set.mock.calls
		.map((call, index) => ({ delay: call[1], result: set.mock.results[index] }))
		.filter((entry) => entry.delay === 60_000)
		.map((entry) => (entry.result as { value?: unknown }).value);
	expect(armed).toHaveLength(1);
	expect(clear.mock.calls.map((call) => call[0])).toContain(armed[0]);
});

it("AC8: 不注入挂起时长时默认 25 秒", async () => {
	const bridge = await startBridge();
	expect(DEFAULT_HOLD_MS).toBe(25_000);
	expect(bridge.holdMs).toBe(25_000);

	const controller = new AbortController();
	const request = next(bridge, controller.signal);
	await new Promise((resolve) => setTimeout(resolve, 300));
	controller.abort();
	await expect(request).rejects.toThrow();
});
