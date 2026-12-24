import {
	buildTailInstruction,
	renderPageList,
	renderToolList,
	withTailInstruction,
} from "../directory/index.ts";
import { buildArchive, InvalidOutputError } from "./archive.ts";
import { isAbort, messageOf, streamDirectory, textOf } from "./attempt.ts";
import { pageBounds } from "./evidence.ts";
import { constraintsOf } from "./memory.ts";
import type {
	PrewarmHooks,
	PrewarmJob,
	PrewarmOptions,
	PrewarmOutcome,
	PrewarmResult,
	PrewarmWait,
} from "./types.ts";

type Pending = {
	readonly controller: AbortController;
	readonly promise: Promise<PrewarmOutcome>;
};

type BranchState = { readonly key: string } & (
	| { readonly pending: Pending; readonly result?: never }
	| { readonly pending?: never; readonly result: PrewarmOutcome }
);

const RETRIES = 3;
const BACKOFF_MS = [1_000, 2_000, 4_000] as const;

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(abortError());
			return;
		}
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = (): void => {
			clearTimeout(timer);
			reject(abortError());
		};
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

function abortError(): Error {
	const error = new Error("compaction aborted");
	error.name = "AbortError";
	return error;
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	if (signal.aborted) return Promise.reject(abortError());
	return new Promise<T>((resolve, reject) => {
		const onAbort = (): void => reject(abortError());
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener("abort", onAbort);
				resolve(value);
			},
			(error) => {
				signal.removeEventListener("abort", onAbort);
				reject(error);
			},
		);
	});
}

export class PrewarmController {
	private readonly options: PrewarmOptions;
	private current?: BranchState;

	constructor(options: PrewarmOptions) {
		this.options = options;
	}

	private forKey(key: string): BranchState | undefined {
		return this.current?.key === key ? this.current : undefined;
	}

	/** 同一快照只跑一轮压缩：失败按配置重试，结果保留到会话或周期切换。 */
	start(job: PrewarmJob, hooks: PrewarmHooks = {}): Promise<PrewarmOutcome> {
		const { key } = job;
		const previous = this.forKey(key);
		if (previous?.pending) return previous.pending.promise;
		if (previous) return Promise.resolve(previous.result);
		this.abortAll();
		const controller = new AbortController();
		const promise = this.execute(job, controller.signal, hooks);
		this.current = {
			key,
			pending: { controller, promise },
		};
		return promise;
	}

	hasInflight(key: string): boolean {
		return this.forKey(key)?.pending !== undefined;
	}

	readyFor(key: string): PrewarmResult | undefined {
		const result = this.forKey(key)?.result;
		return result?.kind === "ready" ? result.artifact : undefined;
	}

	/** 一直等到这轮压缩结束；signal 中止立即取消请求。 */
	async wait(
		key: string,
		signal: AbortSignal | undefined,
	): Promise<PrewarmWait> {
		const current = this.forKey(key);
		if (!current?.pending) return current?.result ?? { kind: "none" };
		const { controller, promise } = current.pending;
		if (signal?.aborted) {
			this.abortAll();
			return { kind: "aborted" };
		}
		return new Promise<PrewarmWait>((resolve) => {
			const finish = (result: PrewarmWait): void => {
				signal?.removeEventListener("abort", onAbort);
				resolve(result);
			};
			const onAbort = (): void => {
				if (this.current === current) this.abortAll();
				else controller.abort();
				finish({ kind: "aborted" });
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			void promise.then(finish);
		});
	}

	abortAll(): void {
		const pending = this.current?.pending;
		this.current = undefined;
		pending?.controller.abort();
	}

	private async execute(
		job: PrewarmJob,
		signal: AbortSignal,
		hooks: PrewarmHooks,
	): Promise<PrewarmOutcome> {
		let correction: string | undefined;
		let result: PrewarmOutcome;
		for (let attempt = 0; ; attempt += 1) {
			const outcome = await this.attempt(job, signal, correction);
			if (outcome.kind === "ready" || outcome.kind === "aborted") {
				result = outcome;
				break;
			}
			if ("correction" in outcome && outcome.correction !== undefined)
				correction = outcome.correction;
			if (attempt >= RETRIES) {
				result = { kind: "failed", message: outcome.message };
				break;
			}
			const delayMs =
				BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)] ?? 1_000;
			hooks.onRetry?.({
				attempt: attempt + 1,
				retries: RETRIES,
				delayMs,
				reason: outcome.message,
			});
			try {
				await (this.options.sleep ?? defaultSleep)(delayMs, signal);
			} catch {
				result = { kind: "aborted" };
				break;
			}
			if (signal.aborted) {
				result = { kind: "aborted" };
				break;
			}
		}
		if (signal.aborted) return { kind: "aborted" };
		this.current = { key: job.key, result };
		return result;
	}

	private async attempt(
		job: PrewarmJob,
		outer: AbortSignal,
		correction: string | undefined,
	): Promise<
		PrewarmOutcome | { kind: "failed"; message: string; correction?: string }
	> {
		const controller = new AbortController();
		const onOuterAbort = (): void => controller.abort();
		outer.addEventListener("abort", onOuterAbort, { once: true });
		let timedOut = false;
		const timeoutMs = job.config.prewarm.waitMs;
		const timer = setTimeout(() => {
			timedOut = true;
			controller.abort();
		}, timeoutMs);
		try {
			const assistant = await raceAbort(
				streamDirectory(
					this.options.stream,
					job,
					this.messages(job, correction),
					controller.signal,
				),
				controller.signal,
			);
			const text = textOf(assistant);
			const archive = await buildArchive(job, text);
			const result: PrewarmResult = {
				...archive,
				usage: assistant.usage,
				stats: {
					...archive.stats,
					stopReason: assistant.stopReason,
					hasText: /\S/.test(text),
				},
			};
			return { kind: "ready", artifact: result };
		} catch (error) {
			if (outer.aborted) return { kind: "aborted" };
			if (timedOut) {
				return { kind: "failed", message: `timed out after ${timeoutMs}ms` };
			}
			if (error instanceof InvalidOutputError) {
				return {
					kind: "failed",
					message: error.message,
					correction: `Previous reply was invalid (${error.correction}). Output only one plain line per listed ID, in order.`,
				};
			}
			if (isAbort(error)) return { kind: "failed", message: "request aborted" };
			return { kind: "failed", message: messageOf(error) };
		} finally {
			clearTimeout(timer);
			outer.removeEventListener("abort", onOuterAbort);
		}
	}

	private messages(job: PrewarmJob, correction: string | undefined) {
		const tools = job.tools ?? [];
		const { maxAnchorChars, maxPointerChars, carryConstraints, memoryTokens } =
			job.config.index;
		const requested = job.pages.map(({ entry, page }) => ({
			...entry,
			bounds: pageBounds(page, maxAnchorChars),
		}));
		const previousConstraints =
			carryConstraints && memoryTokens
				? constraintsOf(job.previous.memory)
				: [];
		const instruction = buildTailInstruction(
			renderPageList(requested, maxAnchorChars),
			memoryTokens,
			maxPointerChars,
			{
				prompt: job.config.prompt,
				toolLines: renderToolList(
					tools.map((item) => item.listEntry),
					maxAnchorChars,
				),
				previousConstraints,
				correction,
			},
		);
		return withTailInstruction(
			job.messages,
			instruction,
			this.options.now?.() ?? Date.now(),
		);
	}
}
