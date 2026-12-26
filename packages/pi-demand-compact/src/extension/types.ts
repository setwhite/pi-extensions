import type { ProjectedSessionEntry } from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type { PlanEntry } from "../plan/index.ts";
import type { PrewarmController, PrewarmOptions } from "../prewarm/index.ts";

export const KIND = "pi-demand-compact";
export const VERSION = 2;

export type AgentMessage = ProjectedSessionEntry["messages"][number];

export type WiringOptions = {
	readonly env?: NodeJS.ProcessEnv;
	readonly configPath?: string;
	/** 测试可注入模型流与时钟；正常运行时留空。 */
	readonly prewarm?: Partial<PrewarmOptions>;
};

export type ToolCallInput = {
	readonly id: string;
	readonly name: string;
	readonly target?: string;
	/** 单一大字符串字段名（如 content/code/command）；空表示按整个参数对象归档。 */
	readonly field?: string;
	readonly content: string;
};

export type ProjectionCache = {
	readonly rootId: string | undefined;
	readonly leafId: string | undefined;
	readonly length: number;
	readonly branchIds: readonly string[];
	readonly config: Config;
	readonly entries: ViewEntry[];
	readonly missingSources: number;
};

export type State = {
	/** undefined 尚未加载，null 表示本会话已报告配置错误。 */
	config?: Config | null;
	/** 当前会话 ID；变化时视为新会话并恢复自动压缩。 */
	sessionId?: string;
	/** 本会话自动压缩已关闭（Esc、超时或预热失败）。新会话恢复。 */
	closed?: boolean;
	/** 当前周期的后台压缩尝试；同一周期只触发一次。 */
	attemptedCycle?: string;
	controller?: PrewarmController;
	projectionCache?: ProjectionCache;
	/** 本轮到线时的叶子，避免收尾重复提交同一份草稿。 */
	turnLeaf?: string | null;
	/** 刚提交一次自动压缩；下一轮若仍高于水位线就关闭自动压缩，避免反复提交。 */
	justCompacted?: boolean;
};

export type ViewEntry = PlanEntry & {
	/** 宿主已替换过的消息和排除的工具不再抽取独立文件。 */
	readonly offloaded?: boolean;
	readonly toolExcluded?: boolean;
	/** 分支里的 0 基条目下标，页标题用 +1。 */
	readonly rawIndex: number;
	/** 含完整块的上下文文本（用于 token 估算与大输出原文落盘）。 */
	readonly text: string;
	/** 进冷页用的干净正文（按配置剔除 thinking）。 */
	readonly pageText: string;
	readonly toolName?: string;
	readonly isError?: boolean;
	readonly command?: string;
	readonly toolTarget?: string;
	/** bashExecution 的执行元数据，供冷页保留退出与截断信息。 */
	readonly exitCode?: number;
	readonly cancelled?: boolean;
	readonly truncated?: boolean;
	readonly fullOutputPath?: string;
	readonly fullOutputError?: string;
	/** 用投影中的正文和工具调用渲染冷页，不修改会话消息。 */
	readonly assistantContent?: readonly unknown[];
	readonly oversizedInputs?: readonly ToolCallInput[];
};
