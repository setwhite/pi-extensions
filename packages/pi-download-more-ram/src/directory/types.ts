export type PageListEntry = {
	readonly number: number;
	readonly from: number;
	readonly to: number;
	readonly task: string;
	/** 页内每条 user 消息的首行；渲染时按 maxAnchorChars 截断。 */
	readonly anchors: readonly string[];
	readonly tools: readonly string[];
	/** 上一页的页号；缺省取 number - 1。 */
	readonly previous?: number;
};

export type PageRef = {
	readonly number: number;
	readonly from: number;
	readonly to: number;
	readonly task: string;
	/** 绝对路径；渲染前统一成正斜杠。 */
	readonly path: string;
	/** 页内 user 首句；旧页可能缺失，预热时从文件补。 */
	readonly anchors?: readonly string[];
	/** 页内工具名；旧页可能缺失，预热时从文件补。 */
	readonly tools?: readonly string[];
};

export type DirectoryPointer = {
	readonly when: string;
	readonly path: string;
};

export type DirectoryGroup = {
	/** 组覆盖的页范围，起点与终点都必须在页清单里。 */
	readonly from: number;
	readonly to: number;
	readonly topic: string;
	readonly pointers: readonly DirectoryPointer[];
};

export type DirectoryPrompts = {
	readonly pagesHeader: string;
	readonly pointer: string;
};

export type ParsedDirectory = {
	readonly groups: readonly DirectoryGroup[];
	readonly dropped: number;
};

export type TailUserMessage = {
	role: "user";
	content: string;
	timestamp: number;
};
