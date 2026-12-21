/**
 * 四个端点：`/status`、`/next`（长轮询）、`/result`、`/command`。
 * 只做校验、解析与应答。排队在 queue.ts，端口归属在 ownership.ts。
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import {
	type ActionName,
	BridgeError,
	type BridgeResult,
	type BridgeStatus,
	type ErrorClass,
	EXTENSION_VERSION_HEADER,
	type ForwardRequest,
	type ForwardResponse,
	HOST_VERSION_HEADER,
	isErrorClass,
	type NextResponse,
} from "../protocol/index.ts";
import type { CommandQueue, Waiter } from "./queue.ts";

/** `/command` 的请求体上限：只装动作参数，一兆足够，超了说明调用方拿错了体。 */
const COMMAND_BODY_LIMIT = 1_000_000;

/** `/result` 的请求体上限：整页截图按屏分块，一张 base64 就有几兆，留足余量。 */
const RESULT_BODY_LIMIT = 64_000_000;

/** 一段路由自己定的失败：状态码与类别都进应答信封，不再由兜底路径猜。 */
class HttpError extends Error {
	readonly status: number;
	readonly errorClass: ErrorClass;

	constructor(status: number, errorClass: ErrorClass, message: string) {
		super(message);
		this.name = "HttpError";
		this.status = status;
		this.errorClass = errorClass;
	}
}

/** 端点要用到的门面能力。 */
export interface BridgeHost {
	/** 桥的地址，用来解析请求 URL。 */
	url(): string;
	/** 桥自己的状态，`/status` 直接回它。 */
	status(): BridgeStatus;
	/** `/next` 的挂起时长。 */
	holdMs: number;
	/** 宿主版本，每次轮询的应答都报给扩展。 */
	hostVersion: string;
	/** 扩展刚轮询了一次：记时间，记版本。 */
	onPoll(reportedVersion: string | undefined): void;
	/** 版本对不上时不发命令。 */
	versionMismatch(): boolean;
	/** 跑一条本地命令。`/command` 转发用；转发方断开时 `signal` 取消这条命令。 */
	sendLocal(
		action: ActionName,
		params: Record<string, unknown> | undefined,
		options: { timeoutMs?: number; signal?: AbortSignal },
	): Promise<unknown>;
	/** 在途命令表。`/next` 与 `/result` 用它取放命令。 */
	commands: CommandQueue;
}

export function createHandler(
	host: BridgeHost,
): (request: IncomingMessage, response: ServerResponse) => void {
	return (request, response) => {
		if (host.status().mode === "stopped") {
			response.setHeader("connection", "close");
			fail(
				response,
				new HttpError(503, "bridge_unreachable", "the bridge stopped"),
			);
			return;
		}
		void route(host, request, response).catch((error: unknown) => {
			fail(response, error);
		});
	};
}

/**
 * 兜底失败。头已经发出去时不能再写：第二次 writeHead 会抛 `ERR_HTTP_HEADERS_SENT`，
 * 把原始错误盖掉，调用方只看到一次头错误。那种情况下只能掐断连接，
 * 让对端从半截应答里看出这次没写完。
 */
function fail(response: ServerResponse, error: unknown): void {
	if (response.headersSent || response.writableEnded) {
		response.destroy();
		return;
	}
	if (error instanceof HttpError) {
		sendJson(response, error.status, {
			ok: false,
			error: { class: error.errorClass, message: error.message },
		});
		return;
	}
	sendJson(response, 500, {
		ok: false,
		error: error instanceof Error ? error.message : String(error),
	});
}

async function route(
	host: BridgeHost,
	request: IncomingMessage,
	response: ServerResponse,
): Promise<void> {
	const url = new URL(request.url ?? "/", host.url());
	if (request.method === "GET" && url.pathname === "/status") {
		sendJson(response, 200, host.status());
		return;
	}
	if (request.method === "GET" && url.pathname === "/next") {
		if (!isBrowserOriginAllowed(request)) {
			sendJson(response, 403, {
				ok: false,
				error: "browser origin not allowed",
			});
			return;
		}
		await handleNext(host, request, response);
		return;
	}
	if (request.method === "POST" && url.pathname === "/result") {
		if (!isBrowserOriginAllowed(request)) {
			sendJson(response, 403, {
				ok: false,
				error: "browser origin not allowed",
			});
			return;
		}
		await handleResult(host, request, response);
		return;
	}
	if (request.method === "POST" && url.pathname === "/command") {
		await handleCommand(host, request, response);
		return;
	}
	sendJson(response, 404, { ok: false, error: "not found" });
}

/** 另一个 Pi 进程转发来的命令：本进程当 owner 代跑，结果按原样回。 */
async function handleCommand(
	host: BridgeHost,
	request: IncomingMessage,
	response: ServerResponse,
): Promise<void> {
	if (!isLocalProcessRequest(request)) {
		sendJson(response, 403, {
			ok: false,
			error: "the bridge accepts local processes only",
		});
		return;
	}
	// 先挂断开监听再读请求体：客户端可能在传体的时候就走了，读完再挂就漏掉这一次。
	const disconnect = abortOnDisconnect(request, response);
	try {
		const body = (await readJson(
			request,
			COMMAND_BODY_LIMIT,
		)) as ForwardRequest;
		// 转发方断开就不再跑这条命令：它已经不在了，结果没人接，后台还白占一次扩展往返。
		const result = await host.sendLocal(body.action, body.params, {
			timeoutMs: body.timeoutMs,
			signal: disconnect.signal,
		});
		const payload: ForwardResponse = { ok: true, result };
		sendJson(response, 200, payload);
	} catch (error) {
		// 请求本身写错了（超长、不是 JSON）：交给兜底路径回 4xx，别包成命令失败。
		if (error instanceof HttpError) throw error;
		const bridgeError =
			error instanceof BridgeError
				? error
				: new BridgeError("page_error", (error as Error).message);
		const payload: ForwardResponse = {
			ok: false,
			error: {
				class: bridgeError.details.error.class,
				message: bridgeError.message,
				execution: bridgeError.details.error.execution,
			},
		};
		sendJson(response, 504, payload);
	} finally {
		disconnect.cleanup();
	}
}

/**
 * 客户端断开就取消这条命令。请求端不参与判断：它的 `close` 在请求体读完时也会发，
 * 拿它当断线信号会把一条正常的命令当场取消。应答端的 `close` 才是连接没了。
 */
function abortOnDisconnect(
	request: IncomingMessage,
	response: ServerResponse,
): { signal: AbortSignal; cleanup: () => void } {
	const controller = new AbortController();
	const abort = () => {
		if (!response.writableEnded) controller.abort();
	};
	request.once("aborted", abort);
	response.once("close", abort);
	return {
		signal: controller.signal,
		cleanup: () => {
			request.off("aborted", abort);
			response.off("close", abort);
		},
	};
}

async function handleNext(
	host: BridgeHost,
	request: IncomingMessage,
	response: ServerResponse,
): Promise<void> {
	const reported = request.headers[EXTENSION_VERSION_HEADER];
	host.onPoll(
		typeof reported === "string" && reported !== "" ? reported : undefined,
	);
	// 每次应答都报期望版本：扩展比自己旧就重载自己，用户不必去扩展页手动刷新。
	response.setHeader(HOST_VERSION_HEADER, host.hostVersion);
	if (host.versionMismatch()) {
		// 版本对不上就不发命令：先入队的也留着，等扩展换成同一版本再来取。
		sendJson(response, 200, { type: "none" } satisfies NextResponse);
		return;
	}
	let closed = false;
	let active: Waiter | undefined;
	const onClose = () => {
		closed = true;
		if (active === undefined) return;
		host.commands.drop(active);
	};
	// 认应答端的 close：请求端的 close 在请求读完时就发，会把一次正常的挂起当成断线。
	response.once("close", onClose);

	const picked = await host.commands.take(
		host.holdMs,
		(waiter) => (active = waiter),
	);

	response.off("close", onClose);
	// take 唤醒与投递之间仍可取消。不能把已报告未执行的命令发给扩展。
	const entry = picked && host.commands.isPending(picked) ? picked : undefined;
	// 写回前再看一眼应答：这条长轮询可能已经被别的路径收掉了。
	if (closed || response.writableEnded) {
		// 长轮询在投递前断线：把取走的命令放回队首，别丢。
		if (entry !== undefined) host.commands.restore(entry);
		return;
	}
	const body: NextResponse =
		entry === undefined
			? { type: "none" }
			: {
					type: "command",
					command: {
						...entry.command,
						remainingMs: entry.deliver(),
					},
				};
	sendJson(response, 200, body);
}

async function handleResult(
	host: BridgeHost,
	request: IncomingMessage,
	response: ServerResponse,
): Promise<void> {
	const result = (await readJson(request, RESULT_BODY_LIMIT)) as BridgeResult;
	const entry = host.commands.claim(result.id);
	if (entry === undefined) {
		sendJson(response, 404, { ok: false, error: "unknown command id" });
		return;
	}
	// claim 已经摘掉这条命令（清定时器、卸 abort 监听），这里只需 settle。
	if (result.ok) entry.resolve(result.result);
	else entry.reject(bridgeErrorFrom(result.error));
	sendJson(response, 200, { ok: true });
}

function sendJson(
	response: ServerResponse,
	status: number,
	body: unknown,
): void {
	response.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
	});
	response.end(JSON.stringify(body));
}

/**
 * 把应答里的失败折成 {@link BridgeError}。
 * 类别由扩展给出，认不出就归 `page_error`：宁可少分类，也不让一句没有 hint 的错落到模型手里。
 * 旧版扩展还回字符串（升级时版本号没变），原样抛出，让 `tools/errors` 的前缀解析照旧生效。
 */
export function bridgeErrorFrom(error: unknown): Error {
	if (typeof error === "string") return new Error(error);
	if (typeof error === "object" && error !== null) {
		const {
			class: errorClass,
			message,
			execution,
		} = error as {
			execution?: unknown;
			class?: unknown;
			message?: unknown;
		};
		if (typeof message === "string" && message !== "")
			return new BridgeError(
				isErrorClass(errorClass) ? errorClass : "page_error",
				message,
				execution === "not_executed" || execution === "unknown"
					? execution
					: errorClass === "timeout"
						? "unknown"
						: undefined,
			);
	}
	return new BridgeError("page_error", "the extension sent no message");
}

/** 扩展的 service worker 带 `chrome-extension://` 的 Origin，网页带的是自己站点的。 */
function isBrowserOriginAllowed(request: IncomingMessage): boolean {
	const origin = String(request.headers.origin ?? "");
	if (origin !== "") return origin.startsWith("chrome-extension://");
	const site = String(request.headers["sec-fetch-site"] ?? "");
	return site === "" || site === "none" || site === "same-origin";
}

/** 本机的 Pi 进程用 fetch，不发 Origin 与 Sec-Fetch-Site。 */
function isLocalProcessRequest(request: IncomingMessage): boolean {
	return !request.headers.origin && !request.headers["sec-fetch-site"];
}

/**
 * 读请求体并解析 JSON。超长回 413、不是 JSON 回 400：
 * 两者都是调用方写错了请求，落到 500 会让人以为是桥自己出了故障。
 */
async function readJson(
	request: IncomingMessage,
	limit: number,
): Promise<unknown> {
	const body = await readBody(request, limit);
	try {
		return JSON.parse(body) as unknown;
	} catch {
		throw new HttpError(400, "bad_args", "the request body is not valid JSON");
	}
}

/**
 * 读请求体，最多留 `limit` 个字节。
 * 超限的字节照样读完再拒绝：中途抛错会掐掉请求流，413 就发不回去了。
 */
async function readBody(
	request: IncomingMessage,
	limit: number,
): Promise<string> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of request) {
		const buffer = chunk as Buffer;
		size += buffer.length;
		if (size <= limit) chunks.push(buffer);
	}
	if (size > limit)
		throw new HttpError(
			413,
			"bad_args",
			`the request body exceeds ${limit} bytes`,
		);
	return Buffer.concat(chunks).toString("utf-8");
}
