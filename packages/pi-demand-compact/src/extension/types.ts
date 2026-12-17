import type {
	ExtensionContext,
	ProjectedSessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type { DirectoryGroup, PageRef } from "../directory/index.ts";
import type { PlanEntry } from "../plan/index.ts";
import type {
	PrewarmCommit,
	PrewarmController,
	PrewarmOptions,
	PrewarmResult,
	Usage,
} from "../prewarm/index.ts";

export const KIND = "pi-demand-compact";
export const VERSION = 2;

export type AgentMessage = ProjectedSessionEntry["messages"][number];

/** 仅用于 createWiring 的固定产物注入，保持已有调用方的字段约定。 */
export type PreparedCompaction = {
	/** 页清单覆盖到的全部页（含旧页）；详情合并时按路径去重。 */
	readonly pages: readonly PageRef[];
	/** 新组；旧组由接线层从 details 里续上。 */
	readonly groups: readonly DirectoryGroup[];
	/** 预热已经拼好的最终摘要（含搬运指针）；缺省时接线层走旧行继承。 */
	readonly summary?: string;
	/** 最终留在目录里的组；搬运后只含未搬走的部分。 */
	readonly detailsGroups?: readonly DirectoryGroup[];
	/** 本轮待提交的冷页覆盖到的最后一条原文序号（1 基）。 */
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

export type WiringOptions = {
	readonly env?: NodeJS.ProcessEnv;
	readonly configPath?: string;
	/** 预热结果来源；测试可注入固定产物，注入后不启动后台预热。 */
	readonly prepared?: (ctx: ExtensionContext) => PreparedCompaction | undefined;
	/** 预热依赖的测试替身；正常运行时留空。 */
	readonly prewarm?: Partial<PrewarmOptions>;
};

export type ToolCallInput = {
	readonly id: string;
	readonly name: string;
	readonly target?: string;
	/** 单一大字符串字段名（如 content/code/command）；空表示按整个参数对象归档。 */
	readonly field?: string;
	readonly content: string;
	readonly tokens: number;
	/** 带 thoughtSignature 的调用不在活跃上下文改写，仅在冷页抽离。 */
	readonly signed: boolean;
};

export type ProjectionCache = {
	readonly rootId: string | undefined;
	readonly leafId: string | undefined;
	readonly length: number;
	readonly config: Config;
	readonly entries: ViewEntry[];
	readonly missingSources: number;
};

export type State = {
	/** undefined 尚未加载，null 表示本会话已报告配置错误。 */
	config?: Config | null;
	controller?: PrewarmController;
	prewarmReport?:
		| Pick<PrewarmResult, "stats" | "usage">
		| { readonly message: string };
	projectionCache?: ProjectionCache;
	/** 后台完成的页数/工具数留到下一个 turn_end 提示。 */
	readyNotice?: { readonly pages: number; readonly tools: number };
	/** 本轮到线时的叶子。确认草稿落盘，并避免收尾再等同一次预热。 */
	turnLeaf?: string | null;
	/** 仅在宿主确认换出草稿后显示。 */
	settleNotice?: string;
	skips: number;
};

export type ViewEntry = PlanEntry & {
	/** 分支里的 0 基条目下标，页标题用 +1。 */
	readonly rawIndex: number;
	/** 含完整块的上下文文本（用于 token 估算与大输出原文落盘）。 */
	readonly text: string;
	/** 进冷页用的干净正文（按配置剔除 thinking）。 */
	readonly pageText: string;
	readonly toolName?: string;
	readonly command?: string;
	readonly toolTarget?: string;
	readonly confirmedChange?: string;
	readonly isError?: boolean;
	/** assistant 投影内容块，供一级改写 toolCall 时保留 thinking/签名/其他块。 */
	readonly assistantContent?: readonly unknown[];
	readonly oversizedInputs?: readonly ToolCallInput[];
};
