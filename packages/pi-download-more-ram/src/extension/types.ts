import type {
	ExtensionContext,
	ProjectedSessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type { PlanEntry } from "../plan/index.ts";
import type {
	PreparedCompaction,
	PrewarmController,
	PrewarmStream,
} from "../prewarm/index.ts";

export const KIND = "pi-download-more-ram";
export const VERSION = 1;

export type AgentMessage = ProjectedSessionEntry["messages"][number];

export type WiringOptions = {
	readonly env?: NodeJS.ProcessEnv;
	readonly configPath?: string;
	/** 预热结果来源；测试可注入固定产物，注入后不启动后台预热。 */
	readonly prepared?: (ctx: ExtensionContext) => PreparedCompaction | undefined;
	/** 预热依赖的测试替身；正常运行时留空。 */
	readonly prewarm?: {
		readonly stream?: PrewarmStream;
		readonly now?: () => number;
		readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
	};
};

export const STATUS_KEY = "pi-download-more-ram";

export type State = {
	config?: Config;
	configError?: string;
	reportedConfig: boolean;
	recorded: WeakSet<object>;
	controller?: PrewarmController;
	skips: number;
};

export type ViewEntry = {
	readonly plan: PlanEntry;
	/** 分支里的 0 基条目下标，页标题用 +1。 */
	readonly rawIndex: number;
	readonly text: string;
	readonly toolName?: string;
	readonly command?: string;
	readonly task: string;
};

export type BranchView = {
	readonly entries: readonly PlanEntry[];
	readonly byId: ReadonlyMap<string, ViewEntry>;
	readonly missingSources: number;
};
