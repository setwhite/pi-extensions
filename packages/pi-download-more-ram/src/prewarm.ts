/** 后台预热：复用主会话 messages 求目录，到线只读产物。不注册工具、不改系统提示词。 */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Config } from "./config.ts";
import {
	buildTailInstruction,
	type DirectoryGroup,
	directoryBudget,
	inheritSummary,
	type PageListEntry,
	type PageRef,
	parseDirectory,
	renderDirectory,
	renderGroupLines,
	renderPageList,
	withTailInstruction,
} from "./directory.ts";
import {
	cleanExpiredPages,
	estimateTokens,
	indexPathFor,
	nextIndexNumber,
	type PagePlan,
	type PageWriteTarget,
	readTextFile,
	writeIndexFile,
	writePage,
} from "./pages.ts";

type ModelRegistry = ExtensionContext["modelRegistry"];
type Stream = ModelRegistry["streamSimple"];
type StreamContext = Parameters<Stream>[1];
type StreamOptions = Parameters<Stream>[2];
type Message = StreamContext["messages"][number];
type AssistantMessage = Awaited<ReturnType<ReturnType<Stream>["result"]>>;
type Usage = AssistantMessage["usage"];

export type PrewarmCommit = {
	/** 尚未落盘的页；Esc 打断等待时整批丢弃。 */
	readonly pages: readonly PrewarmPage[];
	readonly target: PageWriteTarget;
	readonly index?: IndexFile;
};

export type PreparedCompaction = {
	/** 本次预热产出的页；旧页由接线层从 details 里续上。 */
	readonly pages: readonly PageRef[];
	/** 新组；旧组由接线层从 details 里续上。 */
	readonly groups: readonly DirectoryGroup[];
	/** 预热已经拼好的最终摘要（含搬运指针）；缺省时接线层走旧行继承。 */
	readonly summary?: string;
	/** 最终留在目录里的组；搬运后只含未搬走的部分。 */
	readonly detailsGroups?: readonly DirectoryGroup[];
	/** 已落盘页覆盖到的分支条目序号（1 基）；压缩不得越过这里。 */
	readonly coveredTo?: number;
	readonly indexRef?: string;
	/** 模型成功后才提交；等待被打断时不落盘。 */
	readonly commit?: PrewarmCommit;
	readonly usage?: {
		readonly provider: string;
		readonly model: string;
		readonly usage: Usage;
		readonly note?: string;
	};
};

export type PrewarmPage = {
	readonly page: PagePlan;
	readonly target: PageWriteTarget;
	readonly entry: PageListEntry;
};

export type PreviousDirectory = {
	readonly summary?: string;
	readonly ours: boolean;
	readonly groups: readonly DirectoryGroup[];
	readonly indexRef?: string;
};

export type PrewarmJob = {
	/** 分支根条目 id；同一分支复用，换分支即作废。 */
	readonly key: string;
	readonly messages: readonly Message[];
	readonly model: Parameters<Stream>[0];
	readonly sessionId: string;
	/** 进页清单与输出解析的全部页（含旧页）。 */
	readonly pageRefs: readonly PageRef[];
	readonly pageList: readonly PageListEntry[];
	/** 本次要落盘的页。模型成功后才写。 */
	readonly pages: readonly PrewarmPage[];
	/** 上一份就绪产物已写的页；接续时并入产物，避免详情丢失。 */
	readonly carried: readonly PageRef[];
	/** 本次新规划的页路径；落盘前就能拼进目录。 */
	readonly fresh: readonly PageRef[];
	readonly previous: PreviousDirectory;
	/** 当前分支目录；index 文件也写在这里。 */
	readonly target: PageWriteTarget;
	readonly config: Config;
};

export type PrewarmWait =
	| { readonly kind: "ready"; readonly artifact: PreparedCompaction }
	| {
			readonly kind: "failed";
			readonly message: string;
	  }
	| { readonly kind: "timeout" }
	| { readonly kind: "aborted" }
	| { readonly kind: "none" };

export type PrewarmStream = Stream;

export type PrewarmOptions = {
	readonly stream: PrewarmStream;
	readonly now?: () => number;
	readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

type Inflight = {
	readonly key: string;
	readonly controller: AbortController;
	readonly promise: Promise<PreparedCompaction>;
};

export type IndexFile = {
	readonly number: number;
	readonly content: string;
};

type Assembled = {
	readonly summary: string;
	readonly groups: readonly DirectoryGroup[];
	readonly indexRef?: string;
	readonly file?: IndexFile;
};

/** 后台只保留最近一个在途请求与一份就绪产物；换分支时一并作废。 */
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
		const retries = job.config.prewarm.retries;
		let attempt = 0;
		for (;;) {
			if (signal.aborted) throw abortError();
			let assistant: AssistantMessage | undefined;
			let failure = "";
			try {
				const stream = this.stream(
					job.model,
					{ messages },
					optionsOf(job.sessionId, signal),
				);
				assistant = await stream.result();
			} catch (error) {
				if (signal.aborted) throw abortError();
				failure = messageOf(error);
			}
			if (assistant !== undefined) {
				if (assistant.stopReason === "aborted" || signal.aborted) {
					throw abortError();
				}
				if (assistant.stopReason === "length") {
					throw new Error("prewarm output was truncated");
				}
				if (assistant.stopReason !== "error") return assistant;
				failure = assistant.errorMessage ?? "provider error";
			}
			if (!retryable(failure) || attempt >= retries) {
				throw new Error(failure === "" ? "prewarm failed" : failure);
			}
			const delay = job.config.prewarm.backoffMs * 2 ** attempt;
			attempt += 1;
			await this.sleep(delay, signal);
		}
	}
}

/** 提交预热产物：页、index 与过期清理。调用前必须确认本轮压缩会落盘。 */
export async function commitPrewarm(
	artifact: PreparedCompaction,
	config: Config,
	now: number = Date.now(),
): Promise<void> {
	const pending = artifact.commit;
	if (pending === undefined) return;
	for (const planned of pending.pages) {
		await writePage(planned.page, planned.target);
	}
	if (pending.index !== undefined) {
		await writeIndexFile(
			pending.target,
			pending.index.number,
			pending.index.content,
		);
	}
	await cleanExpiredPages(pending.target, config.pages.retentionDays, now);
}

async function assemble(
	job: PrewarmJob,
	newGroups: readonly DirectoryGroup[],
): Promise<Assembled> {
	const prompts = job.config.prompt;
	const previous = job.previous;
	const all = previous.ours
		? [...previous.groups, ...newGroups]
		: [...newGroups];
	const inherited = inheritSummary(
		{
			summary: previous.summary ?? "",
			ours: previous.ours,
		},
		newGroups,
		prompts,
	);
	const budget = (text: string): boolean =>
		directoryBudget(text, estimateTokens, job.config.index.budgetTokens)
			.overBudget;

	if (!budget(inherited) || all.length === 0) {
		return {
			summary: inherited,
			groups: all,
			...(previous.indexRef === undefined
				? {}
				: { indexRef: previous.indexRef }),
		};
	}

	const previousIndex =
		previous.indexRef === undefined
			? undefined
			: await readTextFile(previous.indexRef);
	if (previous.indexRef !== undefined && previousIndex === undefined) {
		// 读不到旧搬运行就不搬：宁可超预算，也不能把旧行丢在上下文外。
		return {
			summary: inherited,
			groups: all,
			indexRef: previous.indexRef,
		};
	}
	const foreign = previous.ours ? "" : (previous.summary ?? "");
	const number = await nextIndexNumber(
		job.target,
		indexNumber(previous.indexRef),
	);
	const path = indexPathFor(job.target, number);
	const kept = [...all];
	const moved: DirectoryGroup[] = [];
	let candidate = buildMoved(foreign, kept, moved, previousIndex, job, path);
	while (kept.length > 0 && budget(candidate.summary)) {
		const group = kept.shift();
		if (group === undefined) break;
		moved.push(group);
		candidate = buildMoved(foreign, kept, moved, previousIndex, job, path);
	}
	if (moved.length === 0) {
		return {
			summary: inherited,
			groups: all,
			...(previous.indexRef === undefined
				? {}
				: { indexRef: previous.indexRef }),
		};
	}

	const content = joinLines([
		previousIndex ?? "",
		renderGroupLines(moved, prompts),
	]);
	return {
		summary: candidate.summary,
		groups: kept,
		indexRef: path,
		file: { number, content },
	};
}

function buildMoved(
	foreign: string,
	kept: readonly DirectoryGroup[],
	moved: readonly DirectoryGroup[],
	previousIndex: string | undefined,
	job: PrewarmJob,
	path: string,
): { readonly summary: string } {
	const prompts = job.config.prompt;
	const facts = indexFacts(previousIndex ?? "", moved);
	const pointer: DirectoryGroup = {
		from: facts.from,
		to: facts.to,
		topic: `更早的历史：${facts.topics.join("，")} …`,
		pointers: [
			{
				when: `早期 ${facts.count} 组（p${pad(facts.from)}-p${pad(facts.to)}）`,
				path,
			},
		],
	};
	const directory = renderDirectory([pointer, ...kept], prompts);
	return { summary: joinLines([foreign, directory]) };
}

function indexFacts(
	previous: string,
	moved: readonly DirectoryGroup[],
): {
	readonly topics: string[];
	readonly count: number;
	readonly from: number;
	readonly to: number;
} {
	const topics = previous
		.split(/\r?\n/)
		.filter((line) => line.startsWith("- "))
		.map((line) => line.slice(2).trim())
		.filter((topic) => topic !== "");
	const numbers = [...previous.matchAll(/p(\d+)-t\d+-\d+-[0-9a-f]{8}\.md/g)]
		.map((matched) => Number(matched[1]))
		.filter((number) => Number.isSafeInteger(number));
	for (const group of moved) {
		topics.push(group.topic);
		numbers.push(group.from, group.to);
	}
	const from = numbers.length === 0 ? 0 : Math.min(...numbers);
	const to = numbers.length === 0 ? 0 : Math.max(...numbers);
	return { topics, count: topics.length, from, to };
}

function indexNumber(previousIndexRef: string | undefined): number[] {
	if (previousIndexRef === undefined) return [];
	const matched = /index-(\d{3})\.md$/.exec(previousIndexRef);
	return matched?.[1] === undefined ? [] : [Number(matched[1])];
}

function optionsOf(sessionId: string, signal: AbortSignal): StreamOptions {
	return { sessionId, signal };
}

function textOf(assistant: AssistantMessage): string {
	const parts: string[] = [];
	for (const block of assistant.content) {
		if (block.type === "text" && typeof block.text === "string") {
			parts.push(block.text);
		}
	}
	return parts.join("\n");
}

function retryable(message: string): boolean {
	if (/\b(429|5\d\d)\b/.test(message)) return true;
	if (
		/rate.?limit|overload|timeout|timed out|network|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket/i.test(
			message,
		)
	) {
		return true;
	}
	if (
		/\b(400|401|403|404)\b|invalid.?api.?key|model.?not.?found|authentication|permission/i.test(
			message,
		)
	) {
		return false;
	}
	return true;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
	if (ms <= 0 || signal.aborted) {
		return signal.aborted ? Promise.reject(abortError()) : Promise.resolve();
	}
	return new Promise((resolve, reject) => {
		const cleanup = (): void => {
			clearTimeout(timer);
			signal.removeEventListener("abort", onAbort);
		};
		const onAbort = (): void => {
			cleanup();
			reject(abortError());
		};
		const timer = setTimeout(() => {
			cleanup();
			resolve();
		}, ms);
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

function abortError(): Error {
	const error = new Error("prewarm aborted");
	error.name = "AbortError";
	return error;
}

function isAbort(error: unknown): boolean {
	return (
		(typeof error === "object" &&
			error !== null &&
			"name" in error &&
			error.name === "AbortError") ||
		(error instanceof Error && /abort/i.test(error.message))
	);
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function joinLines(parts: readonly string[]): string {
	return parts
		.map((part) => part.trimEnd())
		.filter((part) => part !== "")
		.join("\n");
}

function pad(number: number): string {
	return String(number).padStart(3, "0");
}
