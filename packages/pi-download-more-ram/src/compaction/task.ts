import type { CacheTarget } from "../cold-page/index.ts";
import type { Config } from "../config/index.ts";
import type {
	SummaryRecord,
	SummarySide,
	TranscriptMessage,
} from "../summary/index.ts";

/** 预热状态机：只从 pending 走到 ready 或 failed，不回退。 */
export type PrewarmState = "pending" | "ready" | "failed";

/** 一次预热的受理结果：真的起了、复用已有的、被门槛挡下。 */
export type PrewarmStart = "started" | "reused" | "skipped";

/** 无 focus Reduce 预热任务的负载：按时间有序的块摘要与可选上代摘要。 */
export interface ReducePayload {
	records: readonly SummaryRecord[];
	previousSummary?: string;
}

/** 一份可预热的内容；key 由壳按类型、条目 ID 与内容指纹拼，核不自己算哈希。 */
export interface PrewarmTask {
	key: string;
	side: SummarySide;
	/** 内容规模，用来判断够不够预热门槛。 */
	tokens: number;
	messages: readonly TranscriptMessage[];
	/** 摘要缓存定位：预热只写 .summary.json 缓存，不写 .md 原件。 */
	cache: CacheTarget;
	/** 存在时执行无 focus Reduce 合流预热，跳过 phaseMinTokens 门槛。 */
	reduce?: ReducePayload;
	/** 已由封存块划分确认封存的块（如遇超大下轮提前封存），跳过门槛过滤。 */
	sealed?: boolean;
}

/** 注入的摘要调用：必须尊重 signal，失败抛错（原因原样进槽位）。 */
export type WarmSummary = (
	task: PrewarmTask,
	signal: AbortSignal,
) => Promise<SummaryRecord>;

export interface PrewarmDeps {
	config: Config;
	summarize: WarmSummary;
	/** 按缓存目标读回已有产物：原样返回即可，核自己校验字段；缺失返回 undefined。 */
	readCache: (cache: CacheTarget) => Promise<unknown>;
	/** 按缓存目标落盘产物：abort 之后一次都不许调用。 */
	writeCache: (cache: CacheTarget, record: SummaryRecord) => Promise<void>;
}

export interface PrewarmCoordinator {
	request(task: PrewarmTask): PrewarmStart;
	state(key: string): PrewarmState | undefined;
	record(key: string): SummaryRecord | undefined;
	/** 失败原因：只在 failed 槽位上有，ready 与未知 key 都是 undefined。 */
	reason(key: string): string | undefined;
	/**
	 * 获取某 key 的产物：ready 立即返回；pending 复用在途 Promise；
	 * 内存未命中且提供 cache 时回读磁盘并回填 ready。signal 中止只退出本次等待，不杀后台任务。
	 */
	waitFor(
		key: string,
		signal?: AbortSignal,
		cache?: CacheTarget,
	): Promise<SummaryRecord | undefined>;
	/** 取消全部在途与排队任务；之后这个协调器不再受理新任务。 */
	abortAll(): void;
	/** 等所有在途任务收尾。 */
	pending(): Promise<void>;
}

/** 单个在途任务的共享等待句柄：多个 waitFor 复用同一 Promise。 */
export interface Waiter {
	promise: Promise<SummaryRecord | undefined>;
	resolve: (record: SummaryRecord | undefined) => void;
}

export function createWaiter(): Waiter {
	let resolve: (record: SummaryRecord | undefined) => void = () => undefined;
	const promise = new Promise<SummaryRecord | undefined>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

/** 等待共享 Promise，但允许调用方按自己的 signal 提前退出，不误杀后台任务。 */
export function raceSignal<T>(
	promise: Promise<T | undefined>,
	signal: AbortSignal | undefined,
): Promise<T | undefined> {
	if (signal === undefined) return promise;
	if (signal.aborted) return Promise.resolve(undefined);
	return new Promise<T | undefined>((resolve) => {
		const onAbort = () => resolve(undefined);
		signal.addEventListener("abort", onAbort, { once: true });
		void promise.then(
			(value) => {
				signal.removeEventListener("abort", onAbort);
				resolve(value);
			},
			() => {
				signal.removeEventListener("abort", onAbort);
				resolve(undefined);
			},
		);
	});
}
