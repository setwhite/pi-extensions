import type { Complete } from "./contract.ts";

export interface ChainOptions {
	models: readonly string[];
	/** 整条回退链的额外轮数；默认 1 表示失败后把链再走一遍。 */
	retries: number;
	timeoutMs: number;
	prompt: string;
	complete: Complete;
	signal?: AbortSignal;
}

export type ChainResult =
	| { ok: true; text: string; tried: string[] }
	| { ok: false; tried: string[]; aborted: boolean };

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
 * 外部 abort 是取消，不是模型失败：立即收手并让调用方不要计失败。
 */
export async function completeWithFallback(
	options: ChainOptions,
): Promise<ChainResult> {
	const tried: string[] = [];
	for (let round = 0; round <= options.retries; round += 1) {
		for (const model of options.models) {
			if (options.signal?.aborted) return { ok: false, tried, aborted: true };
			tried.push(model);
			try {
				return { ok: true, text: await attempt(options, model), tried };
			} catch {
				if (options.signal?.aborted) return { ok: false, tried, aborted: true };
			}
		}
	}
	return { ok: false, tried, aborted: false };
}
