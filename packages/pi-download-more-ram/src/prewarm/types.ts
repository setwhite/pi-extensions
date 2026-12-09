import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import type {
	DirectoryGroup,
	PageListEntry,
	PageRef,
} from "../directory/index.ts";
import type { PagePlan, PageWriteTarget } from "../pages/index.ts";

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
	readonly index?: IndexFile;
};

export type PreparedCompaction = {
	/** 本次预热产出的页；旧页由接线层从 details 里续上。 */
	readonly pages: readonly PageRef[];
	/** 新组；旧组由接线层从 details 里续上。 */
	readonly groups: readonly DirectoryGroup[];
	/** 预热已经拼好的最终摘要（含搬运指针）；缺省时接线层走旧行继承。 */
	readonly summary?: string;
	/** 最终留在目录里的组；搬运后只含未搬走的部分。 */
	readonly detailsGroups?: readonly DirectoryGroup[];
	/** 已落盘页覆盖到的分支条目序号（1 基）；压缩不得越过这里。 */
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

export type PrewarmPage = {
	readonly page: PagePlan;
	readonly target: PageWriteTarget;
	readonly entry: PageListEntry;
};

export type PreviousDirectory = {
	readonly summary?: string;
	readonly ours: boolean;
	readonly groups: readonly DirectoryGroup[];
	readonly indexRef?: string;
};

export type PrewarmJob = {
	/** 分支根条目 id；同一分支复用，换分支即作废。 */
	readonly key: string;
	readonly messages: readonly Message[];
	readonly model: Parameters<Stream>[0];
	readonly sessionId: string;
	/** 进页清单与输出解析的全部页（含旧页）。 */
	readonly pageRefs: readonly PageRef[];
	readonly pageList: readonly PageListEntry[];
	/** 本次要落盘的页。模型成功后才写。 */
	readonly pages: readonly PrewarmPage[];
	/** 上一份就绪产物已写的页；接续时并入产物，避免详情丢失。 */
	readonly carried: readonly PageRef[];
	/** 本次新规划的页路径；落盘前就能拼进目录。 */
	readonly fresh: readonly PageRef[];
	readonly previous: PreviousDirectory;
	/** 当前分支目录；index 文件也写在这里。 */
	readonly target: PageWriteTarget;
	readonly config: Config;
};

export type PrewarmWait =
	| { readonly kind: "ready"; readonly artifact: PreparedCompaction }
	| {
			readonly kind: "failed";
			readonly message: string;
	  }
	| { readonly kind: "timeout" }
	| { readonly kind: "aborted" }
	| { readonly kind: "none" };

export type PrewarmStream = Stream;

export type PrewarmOptions = {
	readonly stream: PrewarmStream;
	readonly now?: () => number;
	readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

export type IndexFile = {
	readonly number: number;
	readonly content: string;
};
