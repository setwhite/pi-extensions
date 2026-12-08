import type { SummaryRecord, SummarySide } from "../summary/index.ts";
import { parseStoredRecord, reasonOf } from "../summary/index.ts";
import type {
	PrewarmCoordinator,
	PrewarmDeps,
	PrewarmState,
	PrewarmTask,
} from "./task.ts";

/** 一个 key 的槽位：终态槽位带产物，失败槽位带原因。 */
export interface Slot {
	state: PrewarmState;
	record?: SummaryRecord;
	reason?: string;
}

/**
 * 单向状态机的唯一迁移口：只有 pending 能走到 ready 或 failed。
 * 终态之间不许互相覆盖，终态也不许回到 pending，abortAll 判过的 failed
 * 因此不会被迟到的回复复活，迟到的失败也踩不掉已就绪的产物。
 */
export function settle(
	slots: Map<string, Slot>,
	key: string,
	next: Slot,
): void {
	if (slots.get(key)?.state !== "pending") return;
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
			if (controller.signal.aborted) return;
			await deps.writeCache(task, record);
			if (controller.signal.aborted) return;
			settle(slots, task.key, { state: "ready", record });
		} catch (error) {
			// 失败原因原样进槽位：/ram-status 与通知都靠它排障，不再只是一个计数。
			settle(slots, task.key, { state: "failed", reason: reasonOf(error) });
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
			slots.set(task.key, { state: "pending" });
			queue.push(task);
			pump();
			return "started";
		},
		state: (key) => slots.get(key)?.state,
		record: (key) => slots.get(key)?.record,
		reason: (key) => slots.get(key)?.reason,
		abortAll: () => {
			closed = true;
			for (const task of queue.splice(0)) {
				settle(slots, task.key, { state: "failed", reason: "aborted" });
			}
			for (const [key, controller] of controllers) {
				controller.abort();
				settle(slots, key, { state: "failed", reason: "aborted" });
			}
		},
		pending: async () => {
			while (jobs.size > 0) await Promise.all([...jobs]);
		},
	};
}
