import type { Complete } from "./contract.ts";
import { classifyFailure, reasonOf } from "./failure.ts";

export interface ChainOptions {
	models: readonly string[];
	/** 整条回退链的额外轮数；默认 1 表示失败后把链再走一遍。只对瞬时错误生效。 */
	retries: number;
	timeoutMs: number;
	prompt: string;
	complete: Complete;
	signal?: AbortSignal;
}

/** 整链失败时带出最后一次的真实原因：没有它，/ram-status 只剩一个失败计数。 */
export type ChainResult =
	| { ok: true; text: string; tried: string[] }
	| { ok: false; tried: string[]; aborted: boolean; error: string };

/** 单次请求：超时就 abort 并抛错，让调用方换下一个模型。 */
async function attempt(options: ChainOptions, model: string): Promise<string> {
	const controller = new AbortController();
	const forward = () => controller.abort();
	options.signal?.addEventListener("abort", forward, { once: true });
	let timer: ReturnType<typeof setTimeout> | undefined;
	const expired = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => {
			controller.abort();
			reject(new Error(`summary request to ${model} timed out`));
		}, options.timeoutMs);
	});
	try {
		return await Promise.race([
			options.complete({
				model,
				prompt: options.prompt,
				signal: controller.signal,
			}),
			expired,
		]);
	} finally {
		clearTimeout(timer);
		options.signal?.removeEventListener("abort", forward);
	}
}

/**
 * 按 summarizer.models 顺序回退，整链走 retries + 1 轮。
 * 确定性错误（4xx、缺会话头、鉴权）当场收手：再跑一轮既不会成功，又白烧一次失败预算。
 * 外部 abort 是取消，不是模型失败：立即收手并让调用方不要计失败。
 */
export async function completeWithFallback(
	options: ChainOptions,
): Promise<ChainResult> {
	const tried: string[] = [];
	let error = "";
	for (let round = 0; round <= options.retries; round += 1) {
		let fatal = false;
		for (const model of options.models) {
			if (options.signal?.aborted) {
				return { ok: false, tried, aborted: true, error: "aborted" };
			}
			// 提示文案按首次尝试去重：整链走多轮时不再重复 a, b, a, b。
			if (!tried.includes(model)) tried.push(model);
			try {
				return { ok: true, text: await attempt(options, model), tried };
			} catch (failure) {
				if (options.signal?.aborted) {
					return { ok: false, tried, aborted: true, error: "aborted" };
				}
				error = reasonOf(failure);
				fatal = classifyFailure(failure) === "fatal";
				if (fatal) break;
			}
		}
		if (fatal) break;
	}
	return { ok: false, tried, aborted: false, error };
}
