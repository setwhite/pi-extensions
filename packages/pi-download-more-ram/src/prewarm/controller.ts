import {
	buildTailInstruction,
	groupsForPages,
	renderPageList,
	withTailInstruction,
} from "../directory/index.ts";
import { assemble } from "./assemble.ts";
import {
	abortableSleep,
	isAbort,
	messageOf,
	streamDirectory,
	textOf,
} from "./attempt.ts";
import { pageBounds } from "./evidence.ts";
import { workingMemory } from "./memory.ts";
import type {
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

// 刷新时仅保留同一分支的可用产物。失败和取消不阻塞下次重试。
type BranchState = { readonly key: string } & (
	| {
			readonly pending: Pending;
			readonly result?: Extract<PrewarmOutcome, { kind: "ready" }>;
	  }
	| { readonly pending?: never; readonly result: PrewarmOutcome }
);

export class PrewarmController {
	private readonly options: PrewarmOptions;
	private current?: BranchState;

	constructor(options: PrewarmOptions) {
		this.options = options;
	}

	private forKey(key: string): BranchState | undefined {
		return this.current?.key === key ? this.current : undefined;
	}

	/**
	 * 同一分支只在没有在途请求时启动；新任务成功前保留旧就绪产物。
	 * 返回在途结果，调用方据此在成功或失败后收尾。
	 */
	start(job: PrewarmJob): Promise<PrewarmOutcome> {
		const { key } = job;
		const previous = this.forKey(key);
		if (previous?.pending) return previous.pending.promise;
		this.abortAll();
		const controller = new AbortController();
		const promise = this.execute(job, controller.signal);
		this.current = {
			key,
			pending: { controller, promise },
			result: previous?.result.kind === "ready" ? previous.result : undefined,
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

	/** 到线等待：超时、Esc 与失败都返回判定值，不向接线层抛。 */
	async wait(
		key: string,
		timeoutMs: number,
		signal: AbortSignal | undefined,
	): Promise<PrewarmWait> {
		const current = this.forKey(key);
		// 刷新期间保留的旧目录可能缺少刚移入冷区的原文，不能用它结束等待。
		if (!current?.pending) return current?.result ?? { kind: "none" };
		const { controller, promise } = current.pending;
		const cancel = signal
			? AbortSignal.any([signal, controller.signal])
			: controller.signal;
		if (cancel.aborted) {
			this.abortAll();
			return { kind: "aborted" };
		}
		return new Promise<PrewarmWait>((resolve) => {
			const finish = (result: PrewarmWait): void => {
				clearTimeout(timer);
				cancel.removeEventListener("abort", onAbort);
				resolve(result);
			};
			const onAbort = (): void => {
				finish({ kind: "aborted" });
				if (this.current === current) this.abortAll();
			};
			// 超时只结束这次等待，不取消仍可供下一轮使用的请求。
			const timer = setTimeout(() => finish({ kind: "timeout" }), timeoutMs);
			cancel.addEventListener("abort", onAbort, { once: true });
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
	): Promise<PrewarmOutcome> {
		let result: PrewarmOutcome;
		try {
			result = { kind: "ready", artifact: await this.run(job, signal) };
		} catch (error) {
			result = isAbort(error)
				? { kind: "aborted" }
				: { kind: "failed", message: messageOf(error) };
		}
		// 已取消的任务可能比下一次预热更晚返回，不能清空新的在途状态。
		if (signal.aborted) return { kind: "aborted" };
		const previous = this.current?.result;
		this.current = {
			key: job.key,
			result: result.kind === "ready" || !previous ? result : previous,
		};
		return result;
	}

	private async run(
		job: PrewarmJob,
		signal: AbortSignal,
	): Promise<PrewarmResult> {
		if (!job.pages.length)
			throw new Error("prewarm requires at least one new page");
		const { maxAnchorChars, maxPointerChars, memoryTokens } = job.config.index;
		const fresh = job.pages.map(({ entry }) => entry);
		const sources = job.pages.map(({ entry, page, hint }) => ({
			...entry,
			hint,
			bounds: hint ? undefined : pageBounds(page, maxAnchorChars),
		}));
		const instruction = buildTailInstruction(
			renderPageList(
				sources.filter((page) => !page.hint),
				maxAnchorChars,
			),
			memoryTokens,
			maxPointerChars,
		);
		const messages = withTailInstruction(
			job.messages,
			instruction,
			this.options.now?.() ?? Date.now(),
		);
		const assistant = await streamDirectory(
			this.options.stream,
			job,
			messages,
			signal,
			this.options.sleep ?? abortableSleep,
		);
		const text = textOf(assistant);
		const groups = groupsForPages(sources, text, maxPointerChars);
		const memory = workingMemory(
			text,
			memoryTokens,
			job.previous.memory,
			fresh.findLast((page) => page.anchors.length)?.anchors.at(-1),
		);
		const { indexes, ...directory } = await assemble(job, groups);

		// 旧清单里还有单独卸载的热区工具页，不能用它推断冷区已覆盖到哪里。
		const pending = [
			...(job.previous.pending?.pages ?? []),
			...job.pages.map((page, i) => ({ ...page, hint: groups[i]?.topic })),
		];
		const coveredTo = pending.reduce(
			(max, { entry }) => Math.max(max, entry.to),
			0,
		);
		return {
			directory: {
				...directory,
				memory,
				pages: [...job.previous.pages, ...fresh],
			},
			commit: { pages: pending, target: job.target, indexes },
			coveredTo,
			usage: assistant.usage,
		};
	}
}
