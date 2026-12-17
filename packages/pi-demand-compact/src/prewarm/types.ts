import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type {
	DirectoryGroup,
	PageListEntry,
	PageRef,
	ToolListEntry,
} from "../directory/index.ts";
import type {
	PagePlan,
	PageWriteTarget,
	PreparedPageFile,
	PreparedToolFile,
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

export type PrewarmToolItem = {
	/** 唯一键：output 用 entryId，input 用 entryId:toolCallId。 */
	readonly key: string;
	readonly listEntry: ToolListEntry;
};

export type PrewarmCommit = {
	/** 尚未落盘的页；Esc 打断等待时整批丢弃。 */
	readonly pages: readonly PrewarmPage[];
	readonly target: PageWriteTarget;
	/** 冷页引用的独立工具文件；先于冷页幂等落盘。 */
	readonly tools?: readonly PreparedToolFile[];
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
	/** 存活冷页与卸载项引用的独立工具相对路径（<owner16>/tools/<tool>/<hash8>.md），供 GC 零扫盘保护。 */
	readonly toolFiles?: readonly string[];
};

export type CompactionInput = {
	readonly directory: DirectorySnapshot;
	readonly commit?: PrewarmCommit;
	/** 本轮待提交的冷页覆盖到的最后一条原文序号（1 基）。 */
	readonly coveredTo?: number;
	readonly usage?: Usage;
	/** 预热模型为大工具生成的语义回读提示（key -> hint）。 */
	readonly toolHints?: Readonly<Record<string, string>>;
};

/** 固定产物可省略写入与计费信息，真实预热必须提供。 */
export type PrewarmResult = Required<Omit<CompactionInput, "toolHints">> & {
	/** 当前预热覆盖的工具，含请求过但没拿到提示的项。 */
	readonly toolKeys: ReadonlySet<string>;
	readonly stats: {
		readonly pages: number;
		readonly pageHits: number;
		readonly tools: number;
		readonly toolHits: number;
		readonly overBudget: number;
	};
	readonly toolHints?: Readonly<Record<string, string>>;
};

export type PrewarmPage = {
	readonly entry: PageListEntry & PageRef;
	readonly page: PagePlan;
	/** 只复用未改变的待写页的回读提示。 */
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
	readonly toolHints?: Readonly<Record<string, string>>;
};

export type PrewarmJob = {
	/** 分支根条目 id；同一分支复用，换分支即作废。 */
	readonly key: string;
	readonly messages: readonly Message[];
	readonly model: Parameters<Stream>[0];
	readonly sessionId: string;
	/** 只有新冷页需要更新交接。重建目录时，旧待写页只补一次漏写的提示。 */
	readonly pages: readonly PrewarmPage[];
	readonly retainedPages?: readonly PrewarmPage[];
	readonly lastChange?: string;
	/** 本次需要顺手写语义提示的大工具（含热区，防滑入冷区时补算）。 */
	readonly tools?: readonly PrewarmToolItem[];
	/** 用本轮拿到的工具提示定稿，先更新冷页指纹再生成目录。 */
	readonly applyToolHints?: (
		hints: Readonly<Record<string, string>>,
	) => Promise<readonly PrewarmPage[]>;
	/** 本次新冷页正文引用到的待写工具文件。 */
	readonly coldToolFiles?: readonly PreparedToolFile[];
	/** 本次新冷页正文复用到的已存在工具相对路径（如先前一级卸载）。 */
	readonly referencedToolKeys?: readonly string[];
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
