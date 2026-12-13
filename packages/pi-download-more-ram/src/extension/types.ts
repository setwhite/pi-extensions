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
	Usage,
} from "../prewarm/index.ts";

export const KIND = "pi-download-more-ram";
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

export type State = {
	/** undefined 尚未加载，null 表示本会话已报告配置错误。 */
	config?: Config | null;
	controller?: PrewarmController;
	/** 后台完成的页数留到下一个 turn_end 提示。 */
	readyNotice?: number;
	skips: number;
};

export type ViewEntry = PlanEntry & {
	/** 分支里的 0 基条目下标，页标题用 +1。 */
	readonly rawIndex: number;
	readonly text: string;
	readonly toolName?: string;
	readonly command?: string;
};
