import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach } from "vitest";

export interface StubRequest {
	method: string;
	url: string;
	headers: IncomingMessage["headers"];
	body: string;
}

export interface StubReply {
	status?: number;
	contentType?: string;
	body: string;
}

export interface StubServer {
	base: string;
	requests: StubRequest[];
	close: () => Promise<void>;
}

/** 起临时端口所需的最小 server 面（真 `Server` 与测试里的假 server 都满足）。 */
export interface ListenableServer {
	listen(port: number, host: string, onListening: () => void): unknown;
	address: () => AddressInfo | string | null;
	close(onClose?: (error?: Error) => void): unknown;
}

const LISTEN_ATTEMPTS = 10;

/** https://fetch.spec.whatwg.org/#block-bad-port：fetch 对这些端口当场拒发，连接都不建。 */
const BAD_PORTS: ReadonlySet<number> = new Set([
	1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79,
	87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137,
	139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
	540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723,
	2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
	6679, 6697, 10080,
]);

/**
 * 绑定 127.0.0.1 的临时端口并返回端口号。
 *
 * 不用裸 `listen(0)`：内核的动态端口段（本机 1024–15000，见 `netsh int ipv4 show dynamicport tcp`）与 fetch 规范的
 * bad port 名单重叠，抽到名单里的端口时 fetch 会先判 `bad port` 直接拒发，桩 server 一次都不被访问，
 * 用例随机红（实测抽到过 6566）；抽到就关掉重抽。
 */
export async function listenEphemeral(
	server: ListenableServer,
): Promise<number> {
	for (let attempt = 0; attempt < LISTEN_ATTEMPTS; attempt += 1) {
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();
		const port =
			typeof address === "object" && address !== null
				? address.port
				: Number(address);
		if (!BAD_PORTS.has(port)) return port;
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
	throw new Error(
		`连续 ${LISTEN_ATTEMPTS} 次抽到 fetch 拒发的端口，检查本机动态端口范围`,
	);
}

/** 本地桩 server：记录请求的方法 / 路径 / 头 / 体，返回 handler 给定的响应。 */
export async function startStubServer(
	handler: (request: StubRequest) => StubReply,
): Promise<StubServer> {
	const requests: StubRequest[] = [];
	const server = createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => {
			const request: StubRequest = {
				method: req.method ?? "",
				url: req.url ?? "",
				headers: req.headers,
				body: Buffer.concat(chunks).toString("utf-8"),
			};
			requests.push(request);
			const reply = handler(request);
			res.writeHead(reply.status ?? 200, {
				"content-type": reply.contentType ?? "application/json",
			});
			res.end(reply.body);
		});
	});
	const port = await listenEphemeral(server);
	return {
		base: `http://127.0.0.1:${port}`,
		requests,
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
	await Promise.all(cleanups.splice(0).map((close) => close()));
});

/** `startStubServer` + 测试结束自动关闭。 */
export async function startTrackedStubServer(
	handler: (request: StubRequest) => StubReply,
): Promise<StubServer> {
	const stub = await startStubServer(handler);
	cleanups.push(stub.close);
	return stub;
}
