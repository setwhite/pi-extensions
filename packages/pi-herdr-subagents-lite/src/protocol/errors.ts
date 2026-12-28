/** 上游原文里的 pane id 与本机路径一律抹掉：code 已经够模型判断，句柄只留给本包。 */
const PANE_ID = /\b[a-z]\d+:p\d+\b/gi;
const LOCAL_PATH = /(?<![\w:])(?:[A-Za-z]:[\\/]|\/)[^\s"',;)]*/g;

export function withoutHandles(message: string): string {
	return message.replace(PANE_ID, "<pane>").replace(LOCAL_PATH, "<path>");
}

/** 传输层错误带 herdr 错误码：父代理看到 `agent_not_found: ...` 才知道是 pane 没了。 */
export function errorText(error: unknown): string {
	const record = error as { code?: unknown; message?: unknown; name?: unknown };
	const message =
		typeof record?.message === "string" ? record.message : String(error);
	// 按 name 认 HerdrError：protocol 是叶子，不 import herdr 的运行时。
	const code =
		record?.name === "HerdrError" && typeof record.code === "string"
			? record.code
			: undefined;
	return code === undefined
		? withoutHandles(message)
		: `${code}: ${withoutHandles(message)}`;
}

/** 模型看得到的错误码。放在这一层，工具不必为了认它去加载 run。 */
export class ToolError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "ToolError";
		this.code = code;
	}
}
