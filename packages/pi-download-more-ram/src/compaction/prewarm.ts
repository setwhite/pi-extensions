import type { CacheTarget } from "../cold-page/index.ts";
import type { SummaryRecord, SummarySide } from "../summary/index.ts";
import { parseStoredRecord, reasonOf } from "../summary/index.ts";
import {
	createWaiter,
	type PrewarmCoordinator,
	type PrewarmDeps,
	type PrewarmState,
	type PrewarmTask,
	raceSignal,
	type Waiter,
} from "./task.ts";

/** 一个 key 的槽位：终态槽位带产物，失败槽位带原因。 */
export interface Slot {
	state: PrewarmState;
	record?: SummaryRecord;
	reason?: string;
}

/** 单向状态机的唯一迁移口：只有 pending 能走到 ready 或 failed，终态不互相覆盖。 */
export function finishSlot(
	slots: Map<string, Slot>,
	key: string,
	next: Slot,
): boolean {
	if (slots.get(key)?.state !== "pending") return false;
	slots.set(key, next);
	return true;
}

/** 预热协调器：同 key 去重、限并发、在途复用、磁盘回读、abort 后不再写缓存。 */
export function createPrewarm(deps: PrewarmDeps): PrewarmCoordinator {
	const slots = new Map<string, Slot>();
	const waiters = new Map<string, Waiter>();
	const queue: PrewarmTask[] = [];
	const controllers = new Map<string, AbortController>();
	const jobs = new Set<Promise<void>>();
	let closed = false;

	const threshold = (side: SummarySide): number =>
		side === "tool"
			? deps.config.prewarm.bigToolTokens
			: deps.config.prewarm.phaseMinTokens;

	const complete = (key: string, next: Slot): void => {
		if (!finishSlot(slots, key, next)) return;
		const waiter = waiters.get(key);
		waiters.delete(key);
		waiter?.resolve(next.state === "ready" ? next.record : undefined);
	};

	const run = async (
		task: PrewarmTask,
		ctrl: AbortController,
	): Promise<void> => {
		try {
			const cached = parseStoredRecord(await deps.readCache(task.cache));
			if (ctrl.signal.aborted || closed) return;
			if (cached !== undefined) {
				complete(task.key, { state: "ready", record: cached });
				return;
			}
			const record = await deps.summarize(task, ctrl.signal);
			if (ctrl.signal.aborted || closed) return;
			await deps.writeCache(task.cache, record);
			if (ctrl.signal.aborted || closed) return;
			complete(task.key, { state: "ready", record });
		} catch (error) {
			complete(task.key, { state: "failed", reason: reasonOf(error) });
		} finally {
			controllers.delete(task.key);
			pump();
		}
	};

	const pump = (): void => {
		const max = deps.config.prewarm.maxConcurrency;
		while (!closed && controllers.size < max && queue.length > 0) {
			const task = queue.shift();
			if (task === undefined) return;
			const ctrl = new AbortController();
			controllers.set(task.key, ctrl);
			const job = run(task, ctrl);
			jobs.add(job);
			void job.then(() => jobs.delete(job));
		}
	};

	const waitFor = async (
		key: string,
		signal?: AbortSignal,
		cache?: CacheTarget,
	): Promise<SummaryRecord | undefined> => {
		if (signal?.aborted) return undefined;
		const slot = slots.get(key);
		if (slot?.state === "ready") return slot.record;
		if (slot?.state === "failed") return undefined;
		if (slot?.state === "pending") {
			const waiter = waiters.get(key);
			return waiter ? raceSignal(waiter.promise, signal) : undefined;
		}
		if (cache === undefined || closed) return undefined;
		const cached = await raceSignal(
			deps.readCache(cache).then(parseStoredRecord, () => undefined),
			signal,
		);
		if (cached === undefined || closed || signal?.aborted) return undefined;
		if (!slots.has(key)) slots.set(key, { state: "ready", record: cached });
		return cached;
	};

	return {
		request: (task) => {
			if (closed || !deps.config.prewarm.enabled) return "skipped";
			const bypass = task.sealed === true || task.reduce !== undefined;
			if (!bypass && task.tokens < threshold(task.side)) return "skipped";
			if (slots.has(task.key)) return "reused";
			slots.set(task.key, { state: "pending" });
			waiters.set(task.key, createWaiter());
			queue.push(task);
			pump();
			return "started";
		},
		state: (key) => slots.get(key)?.state,
		record: (key) => slots.get(key)?.record,
		reason: (key) => slots.get(key)?.reason,
		waitFor,
		abortAll: () => {
			closed = true;
			for (const task of queue.splice(0)) {
				complete(task.key, { state: "failed", reason: "aborted" });
			}
			for (const [key, ctrl] of controllers) {
				ctrl.abort();
				complete(key, { state: "failed", reason: "aborted" });
			}
		},
		pending: async () => {
			while (jobs.size > 0) await Promise.all([...jobs]);
		},
	};
}
