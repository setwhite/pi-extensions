import type { PageTarget } from "../cold-page/index.ts";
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

/** 注入的摘要调用：必须尊重 signal，失败抛错（原因原样进槽位）。 */
export type WarmSummary = (
	task: PrewarmTask,
	signal: AbortSignal,
) => Promise<SummaryRecord>;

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
	/** 失败原因：只在 failed 槽位上有，ready 与未知 key 都是 undefined。 */
	reason(key: string): string | undefined;
	/** 取消全部在途与排队任务；之后这个协调器不再受理新任务。 */
	abortAll(): void;
	/** 等所有在途任务收尾。 */
	pending(): Promise<void>;
}
