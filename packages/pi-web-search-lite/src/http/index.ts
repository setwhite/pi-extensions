/**
 * 出站 HTTP 唯一出口：超时、UA、AbortSignal、错误归一化。
 * 代理不在这里：出站请求走宿主（pi）的全局 fetch 与它装好的 dispatcher，
 * 代理配置从 pi settings 的 httpProxy 或 HTTP(S)_PROXY 环境变量来。
 * 不认 provider 语义；入口 URL 的 SSRF 校验由调用方在抓取前完成，
 * 本模块只对重定向的每一跳目标调用 `assertPublicUrl`。
 */

import { assertPublicUrl, SsrfError } from "../ssrf/index.ts";

export type HttpErrorType =
	| "timeout"
	| "abort"
	| "http_status"
	| "parse"
	| "network"
	| "redirect"
	| "too_many_redirects"
	| "response_too_large";

/** 结构化 HTTP 错误；模型可见文案由 tools/ 组装。 */
export class HttpError extends Error {
	readonly type: HttpErrorType;
	readonly url: string;
	// status / body 只为诊断与测试保留：模型可见文案由上层从 message 组装，不读这两个字段，别在它们上面加依赖
	readonly status: number | undefined;
	readonly body: string | undefined;

	constructor(
		type: HttpErrorType,
		url: string,
		message: string,
		extra: { status?: number; body?: string } = {},
	) {
		super(message);
		this.name = "HttpError";
		this.type = type;
		this.url = url;
		this.status = extra.status;
		this.body = extra.body;
	}
}

export interface HttpClientOptions {
	timeoutMs: number;
	userAgent: string;
	/** 测试注入；缺省用宿主的全局 `fetch`（pi 启动时装的是 undici，跟着它的 dispatcher 走代理）。 */
	fetchImpl?: typeof globalThis.fetch;
	/** 单次响应体字节上限；缺省 10 MiB。 */
	maxResponseBytes?: number;
}

export interface HttpRequest {
	method?: "GET" | "POST";
	headers?: Record<string, string>;
	body?: string;
	signal?: AbortSignal;
}

export interface HttpTextResult {
	status: number;
	url: string;
	contentType: string | undefined;
	text: string;
}

export interface HttpJsonResult<T> {
	status: number;
	url: string;
	contentType: string | undefined;
	data: T;
}

export interface HttpClient {
	fetchText(url: string, request?: HttpRequest): Promise<HttpTextResult>;
	fetchJson<T>(url: string, request?: HttpRequest): Promise<HttpJsonResult<T>>;
}

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/** cause 链展开深度上限：undici 的套娃一般 2–3 层（TypeError → AggregateError → Error）。 */
const MAX_CAUSE_DEPTH = 4;
/** 响应体上限：超过它就别读了，整页也进不了上下文。 */
const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
/** 错误响应体上限：4xx/5xx 的正文只用于诊断，读这么多就够，超了截断而不是判体积错误。 */
const MAX_ERROR_BODY_BYTES = 64 * 1024;
/** 读体模式：strict 超限抛 response_too_large；truncate 读到上限即停。 */
type ReadMode = "strict" | "truncate";
/** 去 BOM 用；constructor 的默认 ignoreBOM 为 false，等价于 Response.text()。 */
const UTF8 = new TextDecoder("utf-8");

interface RequestState {
	method: string;
	userSignal: AbortSignal | undefined;
	timeout: AbortSignal;
}

export function createHttpClient(options: HttpClientOptions): HttpClient {
	const send = options.fetchImpl ?? globalThis.fetch;
	const maxResponseBytes =
		options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;

	async function readResult(
		url: string,
		request: HttpRequest | undefined,
	): Promise<{
		status: number;
		url: string;
		contentType: string | undefined;
		text: string;
	}> {
		const state: RequestState = {
			method: request?.method ?? "GET",
			userSignal: request?.signal,
			timeout: AbortSignal.timeout(options.timeoutMs),
		};
		const signal =
			state.userSignal === undefined
				? state.timeout
				: AbortSignal.any([state.userSignal, state.timeout]);

		const { response, finalUrl } = await perform(url, request, state, signal);

		// 先看状态码再决定怎么读体：非 2xx 的正文只用于诊断，超限就截断，
		// 不能让超大错误页先撞上体积上限，把状态码丢掉（response_too_large 盖掉 http_status）
		const failed = !response.ok;
		let text: string;
		try {
			text = await readBoundedText(
				response,
				failed
					? Math.min(MAX_ERROR_BODY_BYTES, maxResponseBytes)
					: maxResponseBytes,
				finalUrl,
				state,
				failed ? "truncate" : "strict",
			);
		} catch (cause) {
			throw toHttpError(cause, finalUrl, state);
		}

		if (failed) {
			throw new HttpError(
				"http_status",
				finalUrl,
				`HTTP ${response.status}: ${state.method} ${finalUrl}`,
				{
					status: response.status,
					body: text,
				},
			);
		}
		return {
			status: response.status,
			url: finalUrl,
			contentType: response.headers.get("content-type") ?? undefined,
			text,
		};
	}

	return {
		async fetchText(
			url: string,
			request?: HttpRequest,
		): Promise<HttpTextResult> {
			return readResult(url, request);
		},

		async fetchJson<T>(
			url: string,
			request?: HttpRequest,
		): Promise<HttpJsonResult<T>> {
			const result = await readResult(url, request);
			try {
				return { ...result, data: JSON.parse(result.text) as T };
			} catch {
				throw new HttpError(
					"parse",
					result.url,
					`invalid JSON response: ${request?.method ?? "GET"} ${result.url}`,
				);
			}
		},
	};

	/** 执行请求并跟随重定向；每一跳目标都经 SSRF 静态校验。 */
	async function perform(
		url: string,
		request: HttpRequest | undefined,
		state: RequestState,
		signal: AbortSignal,
	): Promise<{ response: Response; finalUrl: string }> {
		let current = new URL(url);
		let method = state.method;
		let body = request?.body;
		const headers: Record<string, string> = { ...request?.headers };
		// 空 userAgent = 不带自定义头，由运行时补默认值
		if (options.userAgent !== "") headers["user-agent"] = options.userAgent;

		for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
			let response: Response;
			try {
				response = await send(current, {
					method,
					headers: { ...headers },
					body,
					signal,
					redirect: "manual",
				});
			} catch (cause) {
				throw toHttpError(cause, current.href, state);
			}

			const location = response.headers.get("location");
			if (!REDIRECT_STATUSES.has(response.status) || location === null) {
				return { response, finalUrl: current.href };
			}

			await response.body?.cancel().catch(() => undefined); // 尽力释放连接，失败不影响重定向
			const next = redirectTarget(current, location);
			const crossOrigin = next.origin !== current.origin;
			if (
				response.status === 303 ||
				((response.status === 301 || response.status === 302) &&
					method !== "GET" &&
					method !== "HEAD")
			) {
				method = "GET";
				body = undefined;
				for (const key of Object.keys(headers)) {
					if (key.toLowerCase().startsWith("content-")) delete headers[key];
				}
			}
			if (crossOrigin) {
				if (body !== undefined)
					throw new HttpError(
						"redirect",
						current.href,
						"Refusing to forward a request body to another origin",
					);
				dropSensitiveHeaders(headers);
			}
			current = next;
		}
		throw new HttpError(
			"too_many_redirects",
			current.href,
			`too many redirects (limit ${MAX_REDIRECTS}): ${url}`,
		);
	}
}

/** 按字节上限流式读体：response.text() 会一次性读完全部，超大响应能撑爆内存。 */
async function readBoundedText(
	response: Response,
	maxBytes: number,
	url: string,
	state: RequestState,
	mode: ReadMode,
): Promise<string> {
	const truncate = mode === "truncate";
	const declared = Number(response.headers.get("content-length"));
	// 只有 strict 才信 Content-Length 直接判超限；truncate 下仍要读回一段诊断正文
	if (!truncate && Number.isFinite(declared) && declared > maxBytes) {
		await response.body?.cancel().catch(() => undefined);
		throw tooLarge(declared, maxBytes, url, state);
	}
	if (response.body === null) return "";
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	let drained = false;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) {
				drained = true;
				break;
			}
			if (value === undefined) continue;
			if (truncate) {
				const room = maxBytes - total;
				if (value.byteLength > room) {
					if (room > 0) chunks.push(value.subarray(0, room));
					total = maxBytes;
					break;
				}
			}
			total += value.byteLength;
			if (total > maxBytes) throw tooLarge(total, maxBytes, url, state);
			chunks.push(value);
		}
	} finally {
		// 没读完就退出（超限、截断、读体异常）时取消并解锁：否则连接与 reader 一直挂着
		if (!drained) await reader.cancel().catch(() => undefined);
		reader.releaseLock();
	}
	return UTF8.decode(Buffer.concat(chunks, total));
}

function tooLarge(
	bytes: number,
	maxBytes: number,
	url: string,
	state: RequestState,
): HttpError {
	return new HttpError(
		"response_too_large",
		url,
		`response too large (${bytes} bytes > limit ${maxBytes}): ${state.method} ${url}`,
	);
}

/** 解析并校验重定向目标：非法 URL 抛 HttpError，SSRF 命中抛 SsrfError。 */
function redirectTarget(current: URL, location: string): URL {
	let next: URL;
	try {
		next = new URL(location, current);
	} catch {
		throw new HttpError(
			"redirect",
			current.href,
			`invalid redirect target: ${location} (from ${current.href})`,
		);
	}
	assertPublicUrl(next.href);
	return next;
}

/** 归一化 fetch / 读体阶段的异常：区分调用方中断、超时与网络错误。 */
function toHttpError(
	cause: unknown,
	url: string,
	state: RequestState,
): HttpError | SsrfError {
	if (cause instanceof HttpError || cause instanceof SsrfError) return cause;
	if (state.userSignal?.aborted === true)
		return new HttpError(
			"abort",
			url,
			`request aborted: ${state.method} ${url}`,
		);
	if (state.timeout.aborted)
		return new HttpError(
			"timeout",
			url,
			`request timed out: ${state.method} ${url}`,
		);
	const detail = describeCause(cause);
	return new HttpError(
		"network",
		url,
		`network error: ${state.method} ${url}: ${detail}`,
	);
}

/**
 * 展开 cause 链拼出网络错误的原因。
 * undici 外层固定是 "fetch failed"（零信息量），真正的病名在里层：bad port / ECONNREFUSED / ENOTFOUND；
 * 多地址场景里再套一层 AggregateError（自身 message 可能是空串），所以逐层收 code 与 message 并按序去重。
 */
function describeCause(cause: unknown): string {
	const details = new Set<string>();
	const walk = (node: unknown, depth: number): void => {
		if (depth > MAX_CAUSE_DEPTH || node === undefined || node === null) return;
		if (typeof node !== "object") {
			details.add(String(node));
			return;
		}
		const {
			name,
			message,
			code,
			errors,
			cause: nested,
		} = node as {
			name?: unknown;
			message?: unknown;
			code?: unknown;
			errors?: unknown;
			cause?: unknown;
		};
		const text = typeof message === "string" ? message.trim() : "";
		const tag = typeof code === "string" ? code : "";
		if (text !== "" && tag !== "")
			details.add(text.includes(tag) ? text : `${tag}: ${text}`);
		else if (text !== "") details.add(text);
		else if (tag !== "") details.add(tag);
		else if (typeof name === "string" && name !== "Error") details.add(name);
		if (Array.isArray(errors))
			for (const inner of errors) walk(inner, depth + 1);
		walk(nested, depth + 1);
	};
	walk(cause, 0);
	return details.size === 0 ? String(cause) : [...details].join("; ");
}

/**
 * 认证头按名字族判定：枚举具体头名会在下一家 provider 再漏（brave 用的是 `x-subscription-token`）；
 * 跨 origin 时多摘一个非认证头无害，漏摘 key 才是事故，所以宁可放宽。
 */
function isSensitiveHeader(name: string): boolean {
	const lower = name.toLowerCase();
	return (
		lower === "authorization" ||
		lower === "cookie" ||
		lower === "proxy-authorization" ||
		lower.endsWith("token") ||
		lower.endsWith("api-key") ||
		lower.endsWith("api_key") ||
		lower.endsWith("apikey")
	);
}

/** 跨 origin 重定向前摘认证头：目标域不该拿到只该发给来源域的凭据。 */
function dropSensitiveHeaders(headers: Record<string, string>): void {
	for (const key of Object.keys(headers)) {
		if (isSensitiveHeader(key)) delete headers[key];
	}
}
