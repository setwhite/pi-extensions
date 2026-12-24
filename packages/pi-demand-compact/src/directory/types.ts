export type PageListEntry = {
	readonly number: number;
	readonly from: number;
	readonly to: number;
	readonly task: string;
	/** 页内每条 user 消息的单行摘录；渲染时按 maxAnchorChars 截断。 */
	readonly anchors: readonly string[];
	readonly tools: readonly string[];
	readonly bounds?: readonly string[];
};

export type PageRef = {
	readonly number: number;
	readonly from: number;
	readonly to: number;
	readonly task: string;
	/** 绝对路径；渲染前统一成正斜杠。 */
	readonly path: string;
	/** 新页的 user 摘录与工具名；旧页可能缺失。 */
	readonly anchors?: readonly string[];
	readonly tools?: readonly string[];
};

export type DirectoryPointer = {
	readonly when: string;
	readonly path: string;
};

type PageLink = {
	readonly number: number;
	readonly topic: string;
	readonly path: string;
};

/** 旧会话和索引入口允许用多个提示描述一个页范围。 */
type RangeGroup = {
	/** 组覆盖的页范围，起点与终点都必须在页清单里。 */
	readonly from: number;
	readonly to: number;
	readonly topic: string;
	readonly pointers: readonly DirectoryPointer[];
};

export type DirectoryGroup = PageLink | RangeGroup;

export type DirectoryPrompts = {
	readonly pagesHeader: string;
	readonly pointer: string;
};

export type ToolListEntry = {
	/** 预热清单短编号，例如 o1、o2。 */
	readonly id: string;
	readonly toolName: string;
	readonly direction: "input" | "output";
	readonly target?: string;
	readonly lines: number;
	readonly bounds?: readonly string[];
};

export type TailInstructionOptions = {
	readonly prompt: { readonly prewarm: string; readonly memory: string };
	readonly toolLines?: readonly string[];
	readonly previousConstraints?: readonly string[];
	readonly correction?: string;
};

export type TailUserMessage = {
	role: "user";
	content: string;
	timestamp: number;
};
