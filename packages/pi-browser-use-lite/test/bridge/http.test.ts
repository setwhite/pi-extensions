import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import net from "node:net";
import { afterEach, expect, it } from "vitest";
import { type BridgeHost, createHandler } from "../../src/bridge/http.ts";
import { CommandQueue, type PendingEntry } from "../../src/bridge/queue.ts";
import { BridgeError, type BridgeStatus } from "../../src/protocol/index.ts";
import { startBridge as openBridge } from "./start.ts";

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
	for (const close of closers.splice(0)) await close();
});

/** 端点用到的门面能力，只有测试关心的那几项可换。 */
function fakeHost(overrides: Partial<BridgeHost> = {}): BridgeHost {
	const status: BridgeStatus = {
		mode: "server",
		url: "http://127.0.0.1:1",
		connected: false,
		queuedCommands: 0,
		pendingCommands: 0,
	};
	return {
		url: () => "http://127.0.0.1:1",
		status: () => status,
		holdMs: 5_000,
		hostVersion: "9.9.9",
		onPoll: () => undefined,
		versionMismatch: () => false,
		sendLocal: async () => undefined,
		commands: new CommandQueue(),
		...overrides,
	};
}

/** 起一个真的 HTTP 服务，端点就是被测的 handler。 */
async function startHandler(host: BridgeHost): Promise<{
	url: string;
	port: number;
	close: () => Promise<void>;
}> {
	const server = createServer(createHandler(host));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	const port =
		typeof address === "object" && address !== null ? address.port : 0;
	const close = async () => {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	};
	closers.push(close);
	return { url: `http://127.0.0.1:${port}`, port, close };
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

// 条件是真实回环请求的中断/排队状态，判据是「有没有发生」，不是时延预算：
// 全量并行跑满 36 个测试文件时本机实测单次 await 可被饿到 2 秒以上。
async function waitFor(condition: () => boolean, timeoutMs = 10_000) {
	const deadline = Date.now() + timeoutMs;
	while (!condition()) {
		if (Date.now() > deadline)
			throw new Error(`condition not met in ${timeoutMs}ms`);
		await sleep(5);
	}
}

/** 一条排队中的命令，形状照 queue.ts。timer 由用例收尾时清掉。 */
function pendingEntry(id = "c1"): PendingEntry {
	return {
		command: { id, action: "tab.list" },
		deliver: () => 30_000,
		timer: setTimeout(() => undefined, 30_000),
		detach: () => undefined,
		resolve: () => undefined,
		reject: () => undefined,
	};
}

/** 只给 handleNext 用的假请求：GET 没有请求体，route 只读 method、url、headers。 */
class FakeRequest extends EventEmitter {
	method = "GET";
	url = "/next";
	headers: Record<string, string> = {};
	destroyed = false;
	complete = true;
}

/** 只记写入的假应答。close 由用例手动发：真实连接断开与应答结束都会发它。 */
class FakeResponse extends EventEmitter {
	status: number | undefined;
	body: string | undefined;
	headersSent = false;
	writableEnded = false;
	destroyed = false;
	writeHeads = 0;

	setHeader(): this {
		return this;
	}

	writeHead(status: number): this {
		this.status = status;
		this.headersSent = true;
		this.writeHeads += 1;
		return this;
	}

	end(body?: string): this {
		this.body = body;
		this.writableEnded = true;
		return this;
	}

	destroy(): void {
		this.destroyed = true;
	}
}

it("停服后旧连接上的请求返回 503，不再轮询", async () => {
	const host = fakeHost({ holdMs: 1 });
	const stopped = { ...host.status(), mode: "stopped" as const };
	host.status = () => stopped;
	const { url } = await startHandler(host);
	const response = await fetch(`${url}/next`);
	expect(response.status).toBe(503);
	expect(response.headers.get("connection")).toBe("close");
	expect(await response.json()).toMatchObject({
		error: { class: "bridge_unreachable" },
	});
});

it("/command 的请求体超过上限时回 413", async () => {
	const { url } = await startHandler(fakeHost());

	const response = await fetch(`${url}/command`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			action: "page.evaluate",
			params: { js: "x".repeat(1_500_000) },
		}),
	});

	expect(response.status).toBe(413);
	expect(await response.json()).toMatchObject({
		ok: false,
		error: { class: "bad_args", message: expect.stringContaining("exceeds") },
	});
});

it("/result 的上限比 /command 宽：几兆的截图结果收得下", async () => {
	const { url } = await startHandler(fakeHost());

	const response = await fetch(`${url}/result`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			id: "no-such-command",
			ok: true,
			result: { data: "x".repeat(2_000_000) },
		}),
	});

	// 收下了才会走到「认不出这条命令」这一步。
	expect(response.status).toBe(404);
});

it("请求体不是 JSON 时回 400，带走的是 bad_args", async () => {
	const { url } = await startHandler(fakeHost());

	const response = await fetch(`${url}/command`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: "{not json",
	});

	expect(response.status).toBe(400);
	expect(await response.json()).toEqual({
		ok: false,
		error: {
			class: "bad_args",
			message: "the request body is not valid JSON",
		},
	});
});

it("客户端中途断开时 /command 转给 sendLocal 的 signal 被取消", async () => {
	let seen: AbortSignal | undefined;
	const host = fakeHost({
		sendLocal: (_action, _params, options = {}) => {
			seen = options.signal;
			return new Promise((_resolve, rejectPromise) => {
				options.signal?.addEventListener(
					"abort",
					() =>
						rejectPromise(
							new BridgeError("aborted", "the caller aborted the command"),
						),
					{ once: true },
				);
			});
		},
	});
	const { port } = await startHandler(host);

	const socket = net.connect(port, "127.0.0.1");
	socket.on("error", () => undefined);
	try {
		await once(socket, "connect");
		const body = JSON.stringify({ action: "tab.list", timeoutMs: 5_000 });
		socket.write(
			`POST /command HTTP/1.1\r\nHost: 127.0.0.1\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
		);
		await waitFor(() => seen !== undefined);
		expect(seen?.aborted).toBe(false);

		socket.destroy();

		await waitFor(() => seen?.aborted === true);
	} finally {
		socket.destroy();
	}
});

it("转发的命令在客户端断开后离开在途表，不再投递", async () => {
	const bridge = await openBridge({ holdMs: 50 });
	const port = Number(new URL(bridge.url).port);
	const socket = net.connect(port, "127.0.0.1");
	socket.on("error", () => undefined);
	try {
		await once(socket, "connect");
		const body = JSON.stringify({ action: "tab.list", timeoutMs: 5_000 });
		socket.write(
			`POST /command HTTP/1.1\r\nHost: 127.0.0.1\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
		);
		await waitFor(() => bridge.status().pendingCommands === 1);

		socket.destroy();

		// 取消信号到了 owner 这边：命令出队，扩展再也取不到它。
		await waitFor(() => bridge.status().pendingCommands === 0);
		expect(bridge.status().queuedCommands).toBe(0);
		expect(
			await fetch(`${bridge.url}/next`).then(
				(response) => response.json() as Promise<unknown>,
			),
		).toStrictEqual({ type: "none" });
	} finally {
		socket.destroy();
		await bridge.stop();
	}
});

it("应答头已经发出时不再写第二次，只掐断连接", async () => {
	const host = fakeHost({
		status: () =>
			({
				toJSON: () => {
					throw new Error("boom");
				},
			}) as never,
	});
	const handler = createHandler(host);
	const request = new FakeRequest();
	request.url = "/status";
	const response = new FakeResponse();

	handler(request as never, response as never);
	await waitFor(() => response.destroyed);

	expect(response.writeHeads).toBe(1);
	expect(response.destroyed).toBe(true);
	expect(response.body).toBeUndefined();
});

it("/next 的应答端关闭时释放挂起的等待，之后入队的命令回到队列", async () => {
	const host = fakeHost({ holdMs: 5_000 });
	const handler = createHandler(host);
	const request = new FakeRequest();
	const response = new FakeResponse();

	handler(request as never, response as never);
	await sleep(10);

	response.emit("close");
	await sleep(10);

	const entry = pendingEntry();
	host.commands.add(entry);
	try {
		expect(host.commands.queuedCount).toBe(1);
		expect(response.body).toBeUndefined();
		expect(response.headersSent).toBe(false);
	} finally {
		clearTimeout(entry.timer);
	}
});

it("/next 的应答已经结束时把取走的命令放回队首，不写", async () => {
	const host = fakeHost({ holdMs: 5_000 });
	const handler = createHandler(host);
	const request = new FakeRequest();
	const response = new FakeResponse();

	handler(request as never, response as never);
	await sleep(10);

	// 另一条路径已经把应答收掉了：这时再写只会是半截应答。
	response.writableEnded = true;
	const entry = pendingEntry();
	host.commands.add(entry);
	try {
		await waitFor(() => host.commands.queuedCount === 1);
		expect(response.body).toBeUndefined();
		expect(response.headersSent).toBe(false);
	} finally {
		clearTimeout(entry.timer);
	}
});
