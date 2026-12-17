import {
	buildTailInstruction,
	groupsForPages,
	renderPageList,
	renderToolList,
	toolHintsFor,
	withTailInstruction,
} from "../directory/index.ts";
import type { PreparedToolFile } from "../pages/index.ts";
import { assemble } from "./assemble.ts";
import {
	abortableSleep,
	isAbort,
	messageOf,
	streamDirectory,
	textOf,
} from "./attempt.ts";
import { pageBounds, pageEvidence } from "./evidence.ts";
import { constraintsOf, workingMemory } from "./memory.ts";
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
	readonly tools: PrewarmJob["tools"];
};

// 刷新时仅保留同一分支的可用产物。失败和取消不阻塞下次重试。
type BranchState = { readonly key: string } & (
	| {
			readonly pending: Pending;
			readonly result?: Extract<PrewarmOutcome, { kind: "ready" }>;
	  }
	| { readonly pending?: never; readonly result: PrewarmOutcome }
);

function uniqueToolFiles(
	files: readonly PreparedToolFile[],
): PreparedToolFile[] {
	const byKey = new Map<string, PreparedToolFile>();
	for (const file of files) byKey.set(file.relPath, file);
	return [...byKey.values()];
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
			pending: { controller, promise, tools: job.tools },
			result: previous?.result.kind === "ready" ? previous.result : undefined,
		};
		return promise;
	}

	hasInflight(key: string, toolKeys?: ReadonlySet<string>): boolean {
		const pending = this.forKey(key)?.pending;
		if (!toolKeys) return pending !== undefined;
		const ready = this.readyFor(key)?.toolHints;
		return (
			pending?.tools?.some(
				(item) => toolKeys.has(item.key) && !ready?.[item.key],
			) ?? false
		);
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
		const tools = job.tools ?? [];
		if (!job.pages.length && !tools.length)
			throw new Error("prewarm requires a new page or tool");
		const { maxAnchorChars, maxPointerChars, carryConstraints } =
			job.config.index;
		const memoryTokens = job.pages.length ? job.config.index.memoryTokens : 0;
		const retained = job.retainedPages ?? [];
		const requested = [...retained, ...job.pages]
			.filter((page) => !page.hint)
			.map(({ entry, page }) => ({
				...entry,
				bounds: pageBounds(page, maxAnchorChars),
			}));
		const existingHints = job.previous.toolHints ?? {};
		const unhintedTools = tools.filter(
			(item) => existingHints[item.key] === undefined,
		);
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
					unhintedTools.map((item) => item.listEntry),
					maxAnchorChars,
				),
				previousConstraints,
			},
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

		const parsedToolHints = toolHintsFor(
			unhintedTools.map((item) => item.listEntry.id),
			text,
			maxPointerChars,
		);
		const toolHints: Record<string, string> = { ...existingHints };
		for (const item of unhintedTools) {
			const hint = parsedToolHints.get(item.listEntry.id);
			if (hint) toolHints[item.key] = hint;
		}
		const newPages =
			parsedToolHints.size && job.applyToolHints
				? await job.applyToolHints(toolHints)
				: job.pages;
		const pages = [...retained, ...newPages];
		const entries = pages.map(({ entry }) => entry);
		const missed = new Set<number>();
		const groups = groupsForPages(
			pages.map(({ entry, hint }) => ({ ...entry, hint })),
			text,
			maxPointerChars,
			(index) => {
				missed.add(index);
				const page = pages[index];
				return page && pageEvidence(page.page, maxPointerChars);
			},
		);
		const { memory, overBudget } = newPages.length
			? workingMemory(
					text,
					memoryTokens,
					job.previous.memory,
					newPages
						.findLast(({ entry }) => entry.anchors.length)
						?.entry.anchors.at(-1),
					job.lastChange,
				)
			: { memory: job.previous.memory, overBudget: 0 };
		const { indexes, ...directory } = await assemble(job, groups);

		// 旧清单里还有单独卸载的热区工具页，不能用它推断冷区已覆盖到哪里。
		const pending = [
			...(job.previous.pending?.pages ?? []),
			...pages.map((page, i) =>
				missed.has(i) && i >= retained.length
					? page
					: { ...page, hint: groups[i]?.topic },
			),
		];
		const pendingTools = uniqueToolFiles([
			...(job.previous.pending?.tools ?? []),
			...(job.coldToolFiles ?? []),
		]);
		const toolFiles = [
			...new Set([
				...(job.previous.toolFiles ?? []),
				...pendingTools.map((tool) => tool.relPath),
				...(job.referencedToolKeys ?? []),
			]),
		];
		const coveredTo = pending.reduce(
			(max, { entry }) => Math.max(max, entry.to),
			0,
		);
		return {
			directory: {
				...directory,
				memory,
				pages: [...job.previous.pages, ...entries],
				...(toolFiles.length > 0 ? { toolFiles } : {}),
			},
			commit: {
				pages: pending,
				target: job.target,
				...(pendingTools.length > 0 ? { tools: pendingTools } : {}),
				indexes,
			},
			coveredTo,
			usage: assistant.usage,
			toolKeys: new Set(tools.map((item) => item.key)),
			stats: {
				pages: requested.length,
				pageHits: requested.length - missed.size,
				tools: unhintedTools.length,
				toolHits: parsedToolHints.size,
				overBudget,
			},
			...(Object.keys(toolHints).length > 0 ? { toolHints } : {}),
		};
	}
}
