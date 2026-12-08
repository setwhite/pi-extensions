/**
 * summary 模块对外的数据形状。核不 import 宿主类型：消息、模型回复与冷页路径
 * 全部由调用方以普通值传入，类型名是业务名词，不叫 types。
 */
import type { Config } from "../config/index.ts";
import type { Gate } from "./health.ts";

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

/** 一次摘要的结构化结果：凭据由模型给，指针由 compaction 层按落盘结果拼。 */
export interface SummaryRecord {
	notice: string;
	facts: string[];
	open: string[];
	done: string[];
}

/** 状态机的可变部分；迁移全是纯函数，见 health.ts。 */
export interface HealthState {
	health: SummarizerHealth;
	failures: number;
	coolingUntil: number;
	/** 最近一次失败的原因；初始状态与成功后都不带。 */
	lastError?: string;
}

export interface SummaryRequest {
	side: SummarySide;
	messages: TranscriptMessage[];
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
	| {
			outcome: "ok";
			record: SummaryRecord;
			text: string;
			health: HealthState;
			/** Reduce 来源：shortcut / llm / programmatic，供缓存层识别降级结果。 */
			source?: "shortcut" | "llm" | "programmatic";
	  }
	| { outcome: "unconfigured"; reminder: string; health: HealthState }
	| { outcome: "cooling_down"; resumeAt: number; health: HealthState }
	| { outcome: "circuit_open"; health: HealthState }
	| { outcome: "aborted"; health: HealthState }
	| {
			outcome: "failed";
			tried: string[];
			/** 最后一次失败的真实原因，用于提示与 /ram-status。 */
			error: string;
			health: HealthState;
	  };

export interface ReduceRequest {
	previousSummary?: string;
	records: readonly SummaryRecord[];
	focus?: string;
	/** 用户显式 /compact 时允许在 circuit_open 与 cooling_down 下探测一次。 */
	manual?: boolean;
	/** 本次调用专用的模型桥；不填走会话共享桥，压缩用它隔开自己的用量。 */
	complete?: Complete;
	signal?: AbortSignal;
}

export interface SummarizerDeps {
	config: Config;
	complete: Complete;
	now: () => number;
}

/** 模块入口的四个能力：放行判定、Map 摘要、Reduce 合流、查询健康状态。 */
export interface Summarizer {
	/**
	 * 准入判定：冷却与熔断只挡自动请求，手动一律放行一次；
	 * 该侧没有可用总结器时手动也挡。写盘前先问它。
	 */
	admit(side: SummarySide, manual: boolean): Gate;
	summarize(request: SummaryRequest): Promise<SummaryResult>;
	reduce(request: ReduceRequest): Promise<SummaryResult>;
	health(): HealthState;
}
