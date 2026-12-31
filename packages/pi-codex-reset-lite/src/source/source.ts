import { readCache, writeCache } from "./cache.ts";
import { parseRevision, parseSnapshot } from "./parse.ts";
import type { Saved, Source, SourceOptions } from "./types.ts";

const API = "https://aihot.news/api/v1/codex-resets";
/** 来源要求 status 十分钟一次，内容变了才取 recent。 */
const CHECK_INTERVAL_MS = 10 * 60_000;
const NETWORK_RETRY_MS = 60_000;
/** 连着敲命令也最多一分钟查一次。 */
const FORCE_INTERVAL_MS = 60_000;
const TIMEOUT_MS = 15_000;

class HttpError extends Error {
	readonly retryAfterMs: number;

	constructor(response: Response) {
		super(`HTTP ${response.status}`);
		const value = response.headers.get("retry-after") ?? "";
		const wait = /^\d+$/.test(value)
			? Number(value) * 1_000
			: Date.parse(value) - Date.now();
		this.retryAfterMs = Math.max(0, wait || 0);
	}
}

function reason(error: unknown): string {
	if (!(error instanceof Error)) return String(error);
	if (error.name === "TimeoutError") return "Timeout";
	const code = (error.cause as { code?: unknown } | undefined)?.code;
	return typeof code === "string" ? code : error.message;
}

export function createSource(options: SourceOptions): Source {
	const { cachePath, signal, fetch: request = fetch } = options;
	let saved: Saved | undefined;
	let error: string | undefined;
	let retryAt = 0;
	let blockedUntil = 0;
	let running: Promise<void> | undefined;

	const get = async (path: string): Promise<unknown> => {
		const timeout = AbortSignal.timeout(TIMEOUT_MS);
		const response = await request(API + path, {
			headers: {
				Accept: "application/json",
				"User-Agent": "pi-codex-reset-lite",
			},
			signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
		});
		if (!response.ok) throw new HttpError(response);
		return response.json();
	};

	const newerThan = (interval: number): boolean => {
		const age = Date.now() - (saved?.checkedAt ?? 0);
		return age >= 0 && age < interval;
	};

	const check = async (): Promise<Saved> => {
		const revision = parseRevision(await get("/status"));
		if (saved?.revision === revision)
			return { ...saved, checkedAt: Date.now() };
		const recent = await get("/recent");
		return {
			checkedAt: Date.now(),
			// recent 可能是 CDN 旧副本：记它自己的版本，下次对不上会再取。
			revision: parseRevision(recent),
			snapshot: parseSnapshot(recent),
		};
	};

	const run = async (force: boolean): Promise<void> => {
		const interval = force ? FORCE_INTERVAL_MS : CHECK_INTERVAL_MS;
		if (newerThan(interval)) return;
		// 别的 Pi 进程可能刚查过。
		const stored = await readCache(cachePath);
		if (stored && stored.checkedAt > (saved?.checkedAt ?? 0)) saved = stored;
		if (newerThan(interval)) {
			error = undefined;
			return;
		}
		if (Date.now() < (force ? blockedUntil : retryAt)) return;
		try {
			saved = await check();
			error = undefined;
			await writeCache(cachePath, saved);
		} catch (cause) {
			if (signal?.aborted) return;
			error = reason(cause);
			const http = cause instanceof HttpError;
			blockedUntil = Date.now() + (http ? cause.retryAfterMs : 0);
			retryAt = Math.max(
				blockedUntil,
				Date.now() + (http ? CHECK_INTERVAL_MS : NETWORK_RETRY_MS),
			);
		}
	};

	return {
		get saved() {
			return saved;
		},
		get error() {
			return error;
		},
		refresh(force = false) {
			running ??= run(force).finally(() => {
				running = undefined;
			});
			return running;
		},
	};
}
