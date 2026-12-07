import type { PageTarget } from "../cold-page/index.ts";
import type { Config } from "../config/index.ts";
import type {
	SummaryRecord,
	SummarySide,
	TranscriptMessage,
} from "../summary/index.ts";
import { parseStoredRecord } from "../summary/index.ts";

/** 预热状态机：只从 pending 走到 ready 或 failed，不回退。 */
export type PrewarmState = "pending" | "ready" | "failed";

/** 一次预热的受理结果：真的起了、复用已有的、被门槛挡下。 */
export type PrewarmStart = "started" | "reused" | "skipped";

/** 一份可预热的内容；key 由壳按条目 ID 加内容指纹拼，核不自己算哈希。 */
export interface PrewarmTask {
	key: string;
	side: SummarySide;
	/** 内容规模，用来判断够不够预热门槛。 */
	tokens: number;
	messages: readonly TranscriptMessage[];
	/** 冷页定位：产物按它的内容指纹落盘，读时同样从这里合并。 */
	page: PageTarget;
}

/** 注入的摘要调用：必须尊重 signal，失败返回 undefined 或抛错。 */
export type WarmSummary = (
	task: PrewarmTask,
	signal: AbortSignal,
) => Promise<SummaryRecord | undefined>;

export interface PrewarmDeps {
	config: Config;
	summarize: WarmSummary;
	/** 读回已有产物：原样返回即可，核自己校验字段；缺失返回 undefined。 */
	readCache: (task: PrewarmTask) => Promise<unknown>;
	/** 落盘产物：abort 之后一次都不许调用。 */
	writeCache: (task: PrewarmTask, record: SummaryRecord) => Promise<void>;
}

export interface PrewarmCoordinator {
	request(task: PrewarmTask): PrewarmStart;
	state(key: string): PrewarmState | undefined;
	record(key: string): SummaryRecord | undefined;
	/** 取消全部在途与排队任务；之后这个协调器不再受理新任务。 */
	abortAll(): void;
	/** 等所有在途任务收尾。 */
	pending(): Promise<void>;
}

interface Slot {
	state: PrewarmState;
	record?: SummaryRecord;
}

/** 单向迁移收口：ready 只在 pending 时落地，abortAll 判过的 failed 不许复活。 */
function settle(slots: Map<string, Slot>, key: string, next: Slot): void {
	if (next.state === "ready" && slots.get(key)?.state !== "pending") return;
	slots.set(key, next);
}

/**
 * 预热协调器：同 key 去重、限并发、abort 后不再写缓存。
 * 一次会话一个实例，abortAll() 之后作废，重建由壳负责。
 */
export function createPrewarm(deps: PrewarmDeps): PrewarmCoordinator {
	const slots = new Map<string, Slot>();
	const queue: PrewarmTask[] = [];
	const controllers = new Map<string, AbortController>();
	const jobs = new Set<Promise<void>>();
	let closed = false;

	const threshold = (side: SummarySide): number =>
		side === "tool"
			? deps.config.prewarm.bigToolTokens
			: deps.config.prewarm.phaseMinTokens;

	const run = async (
		task: PrewarmTask,
		controller: AbortController,
	): Promise<void> => {
		try {
			const cached = parseStoredRecord(await deps.readCache(task));
			if (controller.signal.aborted) return;
			if (cached !== undefined) {
				settle(slots, task.key, { state: "ready", record: cached });
				return;
			}
			const record = await deps.summarize(task, controller.signal);
			if (record === undefined) {
				settle(slots, task.key, { state: "failed" });
				return;
			}
			if (controller.signal.aborted) return;
			await deps.writeCache(task, record);
			if (controller.signal.aborted) return;
			settle(slots, task.key, { state: "ready", record });
		} catch {
			settle(slots, task.key, { state: "failed" });
		} finally {
			controllers.delete(task.key);
			pump();
		}
	};

	const pump = (): void => {
		while (
			!closed &&
			controllers.size < deps.config.prewarm.maxConcurrency &&
			queue.length > 0
		) {
			const task = queue.shift();
			if (task === undefined) return;
			const controller = new AbortController();
			controllers.set(task.key, controller);
			const job = run(task, controller);
			jobs.add(job);
			void job.then(() => jobs.delete(job));
		}
	};

	return {
		request: (task) => {
			if (closed || !deps.config.prewarm.enabled) return "skipped";
			if (task.tokens < threshold(task.side)) return "skipped";
			if (slots.get(task.key) !== undefined) return "reused";
			settle(slots, task.key, { state: "pending" });
			queue.push(task);
			pump();
			return "started";
		},
		state: (key) => slots.get(key)?.state,
		record: (key) => slots.get(key)?.record,
		abortAll: () => {
			closed = true;
			for (const task of queue.splice(0)) {
				settle(slots, task.key, { state: "failed" });
			}
			for (const [key, controller] of controllers) {
				controller.abort();
				settle(slots, key, { state: "failed" });
			}
		},
		pending: async () => {
			while (jobs.size > 0) await Promise.all([...jobs]);
		},
	};
}
