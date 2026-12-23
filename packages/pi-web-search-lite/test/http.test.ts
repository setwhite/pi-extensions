import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHttpClient, HttpError } from "../src/http/index.ts";
import { SsrfError } from "../src/ssrf/index.ts";
import { listenEphemeral } from "./stub.ts";

const UA = "pi-web-search-lite/test";

type Stub = {
	base: string;
	requests: IncomingMessage[];
	readonly hits: number;
	close: () => Promise<void>;
};

async function startStub(
	handler: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<Stub> {
	const requests: IncomingMessage[] = [];
	const server = createServer((req, res) => {
		requests.push(req);
		handler(req, res);
	});
	const port = await listenEphemeral(server);
	return {
		base: `http://127.0.0.1:${port}`,
		requests,
		get hits() {
			return requests.length;
		},
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}

/** 永不响应的桩 server，用于超时 / 中断用例。 */
async function startHangingStub(): Promise<Stub> {
	return startStub(() => {
		/* 不响应 */
	});
}

function makeClient(
	options: { timeoutMs?: number; maxResponseBytes?: number } = {},
) {
	return createHttpClient({
		timeoutMs: options.timeoutMs ?? 5_000,
		userAgent: UA,
		...(options.maxResponseBytes === undefined
			? {}
			: { maxResponseBytes: options.maxResponseBytes }),
	});
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
	await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

function track<T extends { close: () => Promise<void> }>(stub: T): T {
	cleanups.push(stub.close);
	return stub;
}

describe("http：请求形状与响应", () => {
	it("直连请求带配置的 userAgent，返回 status / contentType / text", async () => {
		const stub = track(
			await startStub((_req, res) => {
				res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
				res.end("hello");
			}),
		);

		const result = await makeClient().fetchText(`${stub.base}/page`);

		expect(result.status).toBe(200);
		expect(result.url).toBe(`${stub.base}/page`);
		expect(result.contentType).toBe("text/plain; charset=utf-8");
		expect(result.text).toBe("hello");
		expect(stub.requests[0]?.headers["user-agent"]).toBe(UA);
	});

	it("userAgent 为空时不带自定义 user-agent，用运行时的默认头", async () => {
		const stub = track(
			await startStub((_req, res) => {
				res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
				res.end("hello");
			}),
		);

		const client = createHttpClient({ timeoutMs: 5_000, userAgent: "" });
		await client.fetchText(`${stub.base}/page`);

		expect(stub.requests[0]?.headers["user-agent"]).not.toBe(UA);
	});

	it("fetchJson 解析 JSON，POST 的 method / headers / body 原样送达", async () => {
		const stub = track(
			await startStub((req, res) => {
				let body = "";
				req.on("data", (chunk) => {
					body += chunk;
				});
				req.on("end", () => {
					res.writeHead(200, { "content-type": "application/json" });
					res.end(
						JSON.stringify({
							method: req.method,
							contentType: req.headers["content-type"],
							body,
						}),
					);
				});
			}),
		);

		const result = await makeClient().fetchJson<{
			method: string;
			contentType: string;
			body: string;
		}>(`${stub.base}/echo`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ q: "hi" }),
		});

		expect(result.data).toEqual({
			method: "POST",
			contentType: "application/json",
			body: '{"q":"hi"}',
		});
	});

	it("非 2xx 抛 http_status，错误含状态码、URL 与响应体", async () => {
		const stub = track(
			await startStub((_req, res) => {
				res.writeHead(404, { "content-type": "text/plain" });
				res.end("missing");
			}),
		);

		const error = await makeClient()
			.fetchText(`${stub.base}/nope`)
			.catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(HttpError);
		expect((error as HttpError).type).toBe("http_status");
		expect((error as HttpError).status).toBe(404);
		expect((error as HttpError).url).toBe(`${stub.base}/nope`);
		expect((error as HttpError).message).toContain("404");
		expect((error as HttpError).message).toContain(`${stub.base}/nope`);
		expect((error as HttpError).body).toContain("missing");
	});

	it("200 但响应不是合法 JSON 时抛 parse", async () => {
		const stub = track(
			await startStub((_req, res) => {
				res.end("not json");
			}),
		);

		const error = await makeClient()
			.fetchJson(`${stub.base}/bad`)
			.catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(HttpError);
		expect((error as HttpError).type).toBe("parse");
	});
});

describe("http：响应体上限与解码", () => {
	it("Content-Length 超限时直接抛 response_too_large，不读体", async () => {
		const stub = track(
			await startStub((_req, res) => {
				res.writeHead(200, {
					"content-type": "text/plain",
					"content-length": "2000",
				});
				res.end("x".repeat(2000));
			}),
		);

		await expect(
			makeClient({ maxResponseBytes: 1000 }).fetchText(`${stub.base}/big`),
		).rejects.toMatchObject({ name: "HttpError", type: "response_too_large" });
	});

	it("没有 Content-Length 的分块响应超限时边读边停", async () => {
		const stub = track(
			await startStub((_req, res) => {
				res.writeHead(200, { "content-type": "text/plain" });
				for (let index = 0; index < 10; index += 1) res.write("x".repeat(300));
				res.end();
			}),
		);

		await expect(
			makeClient({ maxResponseBytes: 1000 }).fetchText(`${stub.base}/chunked`),
		).rejects.toMatchObject({ type: "response_too_large" });
	});

	it("未超限时照常返回全文", async () => {
		const stub = track(
			await startStub((_req, res) => {
				res.writeHead(200, { "content-type": "text/plain" });
				res.end("hello");
			}),
		);

		const result = await makeClient({ maxResponseBytes: 1000 }).fetchText(
			`${stub.base}/ok`,
		);

		expect(result.text).toBe("hello");
	});

	it("超大 404 判 http_status 而不是 response_too_large，正文按小上限截断", async () => {
		const body = "x".repeat(200_000);
		const stub = track(
			await startStub((_req, res) => {
				res.on("error", () => undefined);
				res.writeHead(404, {
					"content-type": "text/plain",
					"content-length": String(body.length),
				});
				res.end(body);
			}),
		);

		const error = await makeClient({ maxResponseBytes: 1000 })
			.fetchText(`${stub.base}/big-missing`)
			.catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(HttpError);
		expect((error as HttpError).type).toBe("http_status");
		expect((error as HttpError).status).toBe(404);
		// 错误正文只用于诊断：留下开头，但不整页缓冲
		expect((error as HttpError).body?.length).toBeGreaterThan(0);
		expect((error as HttpError).body?.length).toBeLessThan(body.length);
	});

	it("同样体积的 200 仍判 response_too_large", async () => {
		const body = "x".repeat(200_000);
		const stub = track(
			await startStub((_req, res) => {
				res.on("error", () => undefined);
				res.writeHead(200, {
					"content-type": "text/plain",
					"content-length": String(body.length),
				});
				res.end(body);
			}),
		);

		await expect(
			makeClient({ maxResponseBytes: 1000 }).fetchText(`${stub.base}/big-ok`),
		).rejects.toMatchObject({ type: "response_too_large" });
	});

	it("超大 4xx 读够上限就断开连接，不把整页拖回来", async () => {
		let socketClosed = false;
		const stub = track(
			await startStub((_req, res) => {
				res.on("error", () => undefined);
				res.writeHead(404, { "content-type": "text/plain" });
				// 一直往连接里灌：客户端不主动取消就会拖到超时
				const timer = setInterval(() => res.write("x".repeat(8 * 1024)), 1);
				res.on("close", () => {
					socketClosed = true;
					clearInterval(timer);
				});
			}),
		);

		const error = await makeClient({ maxResponseBytes: 1000, timeoutMs: 2_000 })
			.fetchText(`${stub.base}/flood-missing`)
			.catch((caught: unknown) => caught);

		expect((error as HttpError).type).toBe("http_status");
		expect((error as HttpError).status).toBe(404);
		await vi.waitFor(() => expect(socketClosed).toBe(true));
	});

	it("带 BOM 的 JSON 仍能解析，与 response.text() 口径一致", async () => {
		const stub = track(
			await startStub((_req, res) => {
				res.writeHead(200, { "content-type": "application/json" });
				res.end('\uFEFF{"ok":true}');
			}),
		);

		const result = await makeClient().fetchJson<{ ok: boolean }>(
			`${stub.base}/bom`,
		);

		expect(result.data).toEqual({ ok: true });
	});
});

describe("http：超时与中断", () => {
	it("timeoutMs 到期抛归一化 timeout 错误", async () => {
		const stub = track(await startHangingStub());

		const error = await makeClient({ timeoutMs: 100 })
			.fetchText(`${stub.base}/slow`)
			.catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(HttpError);
		expect((error as HttpError).type).toBe("timeout");
		expect((error as HttpError).message).toContain(`${stub.base}/slow`);
	});

	it("读体中途断链归一化为 network，且释放 reader 不留悬挂句柄", async () => {
		let pulls = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulls += 1;
				// 第一片正常送达，第二片模拟对端断链
				if (pulls === 1)
					controller.enqueue(new TextEncoder().encode("partial"));
				else controller.error(new Error("socket hang up"));
			},
		});
		const client = createHttpClient({
			timeoutMs: 5_000,
			userAgent: UA,
			fetchImpl: async () => new Response(stream, { status: 200 }),
		});

		const error = await client
			.fetchText("http://first.test/broken")
			.catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(HttpError);
		expect((error as HttpError).type).toBe("network");
		expect((error as HttpError).message).toContain("socket hang up");
		// reader 已取消并解锁：流不再被占用，底层连接才能回收
		expect(stream.locked).toBe(false);
	});

	it("调用方 AbortSignal 中断抛归一化 abort 错误", async () => {
		const stub = track(await startHangingStub());
		const controller = new AbortController();
		setTimeout(() => controller.abort(), 30);

		const error = await makeClient()
			.fetchText(`${stub.base}/slow`, { signal: controller.signal })
			.catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(HttpError);
		expect((error as HttpError).type).toBe("abort");
	});
});

describe("http：重定向守卫", () => {
	it("拒绝 30x 跳到非 http(s) 目标（抛 SsrfError）", async () => {
		const stub = track(
			await startStub((_req, res) => {
				res.writeHead(302, { location: "file:///etc/passwd" });
				res.end();
			}),
		);

		const error = await makeClient()
			.fetchText(`${stub.base}/jump`)
			.catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(SsrfError);
		expect((error as SsrfError).type).toBe("blocked_protocol");
	});

	it("相对 Location 解析后指向本机私有地址同样拒绝", async () => {
		const stub = track(
			await startStub((_req, res) => {
				res.writeHead(301, { location: "/next" });
				res.end();
			}),
		);

		const error = await makeClient()
			.fetchText(`${stub.base}/jump`)
			.catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(SsrfError);
		expect((error as SsrfError).type).toBe("blocked_ip");
	});
});

/** 先 bind 再 close：拿到一个确定没有监听者的端口（listenEphemeral 保证它不在 fetch 的 bad port 名单里）。 */
async function reserveClosedPort(): Promise<number> {
	const server = createServer();
	const port = await listenEphemeral(server);
	await new Promise<void>((resolve) => server.close(() => resolve()));
	return port;
}

describe("http：网络错误文案", () => {
	it("连接被拒时消息带底层 code 与地址，而不是只抄 undici 的 fetch failed", async () => {
		const port = await reserveClosedPort();

		const error = await makeClient({ timeoutMs: 2_000 })
			.fetchText(`http://127.0.0.1:${port}/dead`)
			.catch((caught: unknown) => caught);

		expect(error).toBeInstanceOf(HttpError);
		expect((error as HttpError).type).toBe("network");
		expect((error as HttpError).message).toContain("ECONNREFUSED");
		expect((error as HttpError).message).toContain(`127.0.0.1:${port}`);
	});
});

describe("http：跨源重定向的认证头", () => {
	it.each([307, 308])(
		"does not send a provider request body to another origin on %i",
		async (status) => {
			const send = vi.fn(
				async () =>
					new Response(null, {
						status,
						headers: { location: "https://other.example.org/" },
					}),
			);
			const client = createHttpClient({
				timeoutMs: 5000,
				userAgent: UA,
				fetchImpl: send,
			});
			await expect(
				client.fetchText("https://api.example.org/", {
					method: "POST",
					body: "private query",
				}),
			).rejects.toMatchObject({ type: "redirect" });
			expect(send).toHaveBeenCalledTimes(1);
		},
	);
	it("跨源跳转摘掉认证头，非认证头保留，首跳（同源）照常带", async () => {
		const calls: Array<{ url: string; headers: Record<string, string> }> = [];
		const client = createHttpClient({
			timeoutMs: 5_000,
			userAgent: UA,
			// 注入传输层：不需要 DNS，也不用真代理就能造出跨源跳转
			fetchImpl: async (input, init) => {
				const url = String(input);
				calls.push({
					url,
					headers: { ...(init?.headers as Record<string, string>) },
				});
				if (url === "http://first.test/start") {
					return new Response(null, {
						status: 302,
						headers: { location: "http://second.test/next" },
					});
				}
				return new Response("ok", {
					headers: { "content-type": "text/plain" },
				});
			},
		});

		const result = await client.fetchText("http://first.test/start", {
			headers: {
				authorization: "Bearer secret",
				"x-api-key": "exa-secret",
				"x-subscription-token": "brave-secret",
				accept: "text/plain",
			},
		});

		expect(result.text).toBe("ok");
		expect(calls).toHaveLength(2);
		const [first, second] = calls;
		expect(first?.headers.authorization).toBe("Bearer secret");
		expect(second?.url).toBe("http://second.test/next");
		expect(second?.headers.authorization).toBeUndefined();
		expect(second?.headers["x-api-key"]).toBeUndefined();
		expect(second?.headers["x-subscription-token"]).toBeUndefined();
		expect(second?.headers.accept).toBe("text/plain");
	});
});
