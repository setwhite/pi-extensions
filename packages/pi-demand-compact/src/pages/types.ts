/** 一条进页的会话条目；index 是分支里的条目序号，从 1 起。 */
export type PageEntry = {
	readonly index: number;
	/** 标题第一个字段：user、assistant 或工具名。 */
	readonly role: string;
	/** 标题第二个字段：工具调用摘要，例如 bash 的 command。 */
	readonly tool?: string;
	readonly exitCode?: number;
	readonly cancelled?: boolean;
	readonly truncated?: boolean;
	readonly fullOutputPath?: string;
	readonly fullOutputError?: string;
	/** 超大条目跨文件时的分卷号。 */
	readonly part?: number;
	/** 正文改成工具指针时，保留主会话中的首尾定位片段，不落盘。 */
	readonly sourceBounds?: readonly string[];
	/** 含思考、调用参数或归档指针时，仅用显式的正文摘录兜底。空串表示无可用摘录。 */
	readonly evidence?: string;
	/** 原样进页的正文。 */
	readonly content: string;
};

/** 一个落在 pi turn 边界上的最小分组，页边界只能落在分组之后。 */
export type PageTurn = {
	readonly entries: readonly PageEntry[];
};

export type PageLimits = {
	readonly minTokens: number;
	/** 按用户轮封页时的单页上限；未传时不额外限制。 */
	readonly maxTokens?: number;
	readonly maxBytes: number;
	readonly maxLines?: number;
	/** 超过 minTokens 后优先在下一个 user 消息边界封页。 */
	readonly splitByUserTurn?: boolean;
	/** 本次划分的起始页号，默认 1。跨压缩递增由调用方给。 */
	readonly firstPage?: number;
};

export type PagePlan = {
	readonly number: number;
	readonly from: number;
	readonly to: number;
	readonly task: string;
	readonly turns: readonly PageTurn[];
	readonly tokens: number;
	readonly bytes: number;
};

export type PagePrompts = {
	readonly pageHeading: string;
	readonly taskLine: string;
};

export type PageWriteTarget = {
	/** 已解析的 pages.dir。 */
	readonly dir: string;
	readonly sessionId: string;
	readonly branchLeafId: string;
	readonly prompt?: PagePrompts;
};

/** 页文件里能重建页清单的字段。 */
export type PageFileMeta = {
	readonly number: number;
	readonly from: number;
	readonly to: number;
	readonly task: string;
	readonly anchors: readonly string[];
	readonly tools: readonly string[];
};

/** 路径、内容与页号计数器绑定同一写入目标，连续预热时不跟随新叶节点。 */
export type PreparedPageFile = {
	readonly target: PageWriteTarget;
	readonly number: number;
	readonly path: string;
	readonly content: string;
};
