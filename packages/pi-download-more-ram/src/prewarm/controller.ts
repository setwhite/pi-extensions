import type { PageRef } from "../directory/index.ts";
import {
	buildTailInstruction,
	parseDirectory,
	renderPageList,
	withTailInstruction,
} from "../directory/index.ts";
import { assemble } from "./assemble.ts";
import {
	abortableSleep,
	abortError,
	isAbort,
	messageOf,
	streamDirectory,
	textOf,
} from "./attempt.ts";
import type {
	AssistantMessage,
	Message,
	PreparedCompaction,
	PrewarmJob,
	PrewarmOptions,
	PrewarmWait,
	Stream,
} from "./types.ts";

type Inflight = {
	readonly key: string;
	readonly controller: AbortController;
	readonly promise: Promise<PreparedCompaction>;
};

export class PrewarmController {
	private readonly stream: Stream;
	private readonly now: () => number;
	private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
	private inflight: Inflight | undefined;
	private ready: { key: string; artifact: PreparedCompaction } | undefined;

	constructor(options: PrewarmOptions) {
		this.stream = options.stream;
		this.now = options.now ?? Date.now;
		this.sleep = options.sleep ?? abortableSleep;
	}

	/** 同一分支只在没有在途请求时启动；新任务成功前保留旧就绪产物。 */
	start(job: PrewarmJob): void {
		if (this.inflight?.key === job.key) return;
		if (this.inflight !== undefined) {
			this.inflight.controller.abort();
			this.inflight = undefined;
		}
		if (this.ready?.key !== job.key) this.ready = undefined;
		const controller = new AbortController();
		const promise = this.run(job, controller.signal)
			.then((artifact) => {
				if (!controller.signal.aborted) {
					this.ready = { key: job.key, artifact };
				}
				return artifact;
			})
			.finally(() => {
				if (this.inflight?.controller === controller) this.inflight = undefined;
			});
		promise.catch(() => undefined);
		this.inflight = { key: job.key, controller, promise };
	}

	hasInflight(key: string): boolean {
		return this.inflight?.key === key;
	}

	readyFor(key: string): PreparedCompaction | undefined {
		return this.ready?.key === key ? this.ready.artifact : undefined;
	}

	/** 到线等待：超时、Esc 与失败都返回判定值，不向接线层抛。 */
	async wait(
		key: string,
		timeoutMs: number,
		signal: AbortSignal | undefined,
	): Promise<PrewarmWait> {
		if (this.ready?.key === key) {
			return { kind: "ready", artifact: this.ready.artifact };
		}
		const inflight = this.inflight;
		if (inflight?.key !== key) return { kind: "none" };
		const dropInflight = (): void => {
			inflight.controller.abort();
			if (this.inflight === inflight) this.inflight = undefined;
		};
		if (signal?.aborted === true) {
			dropInflight();
			return { kind: "aborted" };
		}

		return await new Promise<PrewarmWait>((resolve) => {
			let done = false;
			const finish = (result: PrewarmWait): void => {
				if (done) return;
				done = true;
				clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
				resolve(result);
			};
			const timer = setTimeout(
				() => finish({ kind: "timeout" }),
				Math.max(0, timeoutMs),
			);
			const onAbort = (): void => {
				dropInflight();
				finish({ kind: "aborted" });
			};
			signal?.addEventListener("abort", onAbort, { once: true });
			inflight.promise.then(
				(artifact) => finish({ kind: "ready", artifact }),
				(error: unknown) =>
					finish(
						isAbort(error)
							? { kind: "aborted" }
							: { kind: "failed", message: messageOf(error) },
					),
			);
		});
	}

	abortAll(): void {
		this.inflight?.controller.abort();
		this.inflight = undefined;
		this.ready = undefined;
	}

	private async run(
		job: PrewarmJob,
		signal: AbortSignal,
	): Promise<PreparedCompaction> {
		const instruction = buildTailInstruction(
			renderPageList(job.pageList, job.config.index.maxAnchorChars),
		);
		const messages = withTailInstruction(job.messages, instruction, this.now());
		const assistant = await this.complete(job, messages, signal);
		const text = textOf(assistant);
		if (text.trim() === "") throw new Error("prewarm returned no directory");

		const parsed = parseDirectory(
			text,
			job.pageRefs,
			job.config.index.maxPointerChars,
		);
		if (parsed.groups.length === 0) {
			throw new Error("prewarm returned no usable groups");
		}
		const assembled = await assemble(job, parsed.groups);
		if (signal.aborted) throw abortError();

		const pages: PageRef[] = [...job.carried, ...job.fresh];
		const coveredTo = job.pageRefs.reduce(
			(max, page) => Math.max(max, page.to),
			0,
		);
		return {
			pages,
			groups: parsed.groups,
			...(coveredTo === 0 ? {} : { coveredTo }),
			summary: assembled.summary,
			detailsGroups: assembled.groups,
			...(assembled.indexRef === undefined
				? {}
				: { indexRef: assembled.indexRef }),
			commit: {
				pages: job.pages,
				target: job.target,
				...(assembled.file === undefined ? {} : { index: assembled.file }),
			},
			usage: {
				provider: assistant.provider,
				model: assistant.responseModel ?? assistant.model,
				usage: assistant.usage,
				note: "prewarm",
			},
		};
	}

	private async complete(
		job: PrewarmJob,
		messages: Message[],
		signal: AbortSignal,
	): Promise<AssistantMessage> {
		return await streamDirectory(
			this.stream,
			job,
			messages,
			signal,
			this.sleep,
		);
	}
}
