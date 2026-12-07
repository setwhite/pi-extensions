/**
 * summary 模块对外的数据形状。核不 import 宿主类型：消息、模型回复与冷页路径
 * 全部由调用方以普通值传入，类型名是业务名词，不叫 types。
 */
import type { Config } from "../config/index.ts";

/** 熔断状态机的位置。 */
export type SummarizerHealth = "idle" | "cooling_down" | "circuit_open";

/** 配置里两侧独立开关：tool 管超大工具输出，phase 管早期阶段摘要。 */
export type SummarySide = "tool" | "phase";

/** 一条待摘要的消息；tokens 由调用方估好，核不估算。 */
export interface TranscriptMessage {
	role: "user" | "assistant" | "tool";
	text: string;
	tokens: number;
}

/** 发给注入 complete 的请求。刻意没有 tools 字段：摘要请求不带工具定义。 */
export interface CompletionRequest {
	model: string;
	prompt: string;
	signal: AbortSignal;
}

/** 壳注入的模型调用；抛错或超时都靠它表示单次失败。 */
export type Complete = (request: CompletionRequest) => Promise<string>;

/** 一次摘要的结构化结果：凭据由模型给，指针由程序拼。 */
export interface SummaryRecord {
	notice: string;
	facts: string[];
	open: string[];
	done: string[];
	pointers: string[];
}

/** 状态机的可变部分；迁移全是纯函数，见 health.ts。 */
export interface HealthState {
	health: SummarizerHealth;
	failures: number;
	coolingUntil: number;
}

export interface SummaryRequest {
	side: SummarySide;
	messages: TranscriptMessage[];
	previous?: SummaryRecord[];
	/** 本次冷页实际落盘路径；指针里的 {path} 只取这个值。 */
	coldPagePath: string;
	/** 用户显式 /compact 时允许在 circuit_open 与 cooling_down 下探测一次。 */
	manual?: boolean;
	/** 本次调用专用的模型桥；不填走会话共享桥，压缩用它隔开自己的用量。 */
	complete?: Complete;
	signal?: AbortSignal;
}

/**
 * 一次摘要的结果。aborted 与 failed 是两件事：前者是外部取消（切分支、shutdown），
 * 调用方要静默收手；后者是整条回退链真的失败，要计数并给用户一条提示。
 */
export type SummaryResult =
	| { outcome: "ok"; record: SummaryRecord; text: string; health: HealthState }
	| { outcome: "unconfigured"; reminder: string; health: HealthState }
	| { outcome: "cooling_down"; resumeAt: number; health: HealthState }
	| { outcome: "circuit_open"; health: HealthState }
	| { outcome: "aborted"; health: HealthState }
	| { outcome: "failed"; tried: string[]; health: HealthState };

/** 结果分类从联合类型取出，与 SummarizerHealth 一样是显式字面量，不用布尔拼接。 */
export type SummaryOutcome = SummaryResult["outcome"];

export interface SummarizerDeps {
	config: Config;
	complete: Complete;
	now: () => number;
}

/** 模块入口的两个能力：生成摘要、查询健康状态。 */
export interface Summarizer {
	summarize(request: SummaryRequest): Promise<SummaryResult>;
	health(): HealthState;
}
