import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type {
	DirectoryGroup,
	PageListEntry,
	PageRef,
} from "../directory/index.ts";
import type {
	PagePlan,
	PageWriteTarget,
	PreparedPageFile,
} from "../pages/index.ts";

export type ModelRegistry = ExtensionContext["modelRegistry"];
export type Stream = ModelRegistry["streamSimple"];
export type StreamContext = Parameters<Stream>[1];
export type StreamOptions = Parameters<Stream>[2];
export type Message = StreamContext["messages"][number];
export type AssistantMessage = Awaited<
	ReturnType<ReturnType<Stream>["result"]>
>;
export type Usage = AssistantMessage["usage"];

export type PrewarmCommit = {
	/** 尚未落盘的页；Esc 打断等待时整批丢弃。 */
	readonly pages: readonly PrewarmPage[];
	readonly target: PageWriteTarget;
	/** 子段先写，入口最后写；替换入口不能丢掉仍被引用的待写子段。 */
	readonly indexes?: readonly IndexFile[];
};

/** 完整目录。搬运后 groups 只包含仍在摘要内的组，可以为空。 */
export type DirectorySnapshot = {
	readonly pages: readonly PageRef[];
	readonly groups: readonly DirectoryGroup[];
	readonly summary: string;
	/** 与历史目录分开维护，压缩时只插入最新一份。 */
	readonly memory?: string;
	readonly indexRef?: string;
};

export type CompactionInput = {
	readonly directory: DirectorySnapshot;
	readonly commit?: PrewarmCommit;
	/** 本轮待提交的冷页覆盖到的最后一条原文序号（1 基）。 */
	readonly coveredTo?: number;
	readonly usage?: Usage;
};

/** 固定产物可省略写入与计费信息，真实预热必须提供。 */
export type PrewarmResult = Required<CompactionInput>;

export type PrewarmPage = {
	readonly entry: PageListEntry & PageRef;
	readonly page: PagePlan;
	/** 仅复用未改变的待写页的已核对提示。 */
	readonly hint?: string;
} & (
	| { readonly file: PreparedPageFile }
	// 兼容 createWiring 注入尚未渲染的页计划。
	| { readonly target: PageWriteTarget }
);

export type PreviousDirectory = DirectorySnapshot & {
	readonly ours: boolean;
	readonly pending?: PrewarmCommit;
	/** 本扩展摘要继承的原生摘要；重建目录时仍保留。 */
	readonly foreignSummary?: string;
};

export type PrewarmJob = {
	/** 分支根条目 id；同一分支复用，换分支即作废。 */
	readonly key: string;
	readonly messages: readonly Message[];
	readonly model: Parameters<Stream>[0];
	readonly sessionId: string;
	/** 本次新规划的页。只让模型为这些页写提示。 */
	readonly pages: readonly PrewarmPage[];
	readonly previous: PreviousDirectory;
	/** 当前分支目录；新建 index 写在这里。 */
	readonly target: PageWriteTarget;
	readonly config: Config;
};

export type PrewarmOutcome =
	| { readonly kind: "ready"; readonly artifact: PrewarmResult }
	| { readonly kind: "failed"; readonly message: string }
	| { readonly kind: "aborted" };

export type PrewarmWait =
	| PrewarmOutcome
	| { readonly kind: "timeout" }
	| { readonly kind: "none" };

export type PrewarmStream = Stream;

export type PrewarmOptions = {
	readonly stream: PrewarmStream;
	readonly now?: () => number;
	readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

export type IndexFile = {
	readonly target: PageWriteTarget;
	readonly number: number;
	readonly content: string;
};
