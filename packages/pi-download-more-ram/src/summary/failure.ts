/** 失败分类：确定性错误不再跑第二轮回退，瞬时错误按 retries 重试。 */

/** 客户端与协议错误的状态码：同样的请求再发一次只会拿到同样的答案。 */
const FATAL_CODES = new Set([400, 401, 403, 404, 405, 409, 413, 422]);

/**
 * 文案里的三位数只在开头，或紧跟 HTTP / status / code 标记时才算状态码。
 * 没有这条，`\b400\b` 会把 "retry in 400 ms" 与 "after 405 ms" 判成确定性错误。
 */
const MARKED_CODE =
	/(?:\bHTTP(?:\s+status)?|\bstatus(?:\s+code)?|\bcode|^)\s*[:=]?\s*(\d{3})\b/gi;

/** 没有状态码的确定性错误：缺会话头与鉴权类。 */
const FATAL_TEXT =
	/missing[ _-]?session[ _-]?id|unauthorized|forbidden|invalid api key|authentication failed|not found/i;

export type FailureKind = "fatal" | "transient";

/** 读失败原因：错误对象取 message，其余按字符串。 */
export function reasonOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * 读错误对象上的 HTTP 状态：provider 常把它放在属性里，比文案可信。
 * 不是 100 到 599 的整数就当没给，继续看文案。
 */
function statusOf(error: unknown): number | undefined {
	if (typeof error !== "object" || error === null) return undefined;
	for (const key of ["status", "statusCode"]) {
		const value = (error as Record<string, unknown>)[key];
		const status = typeof value === "number" ? value : Number(value);
		if (Number.isInteger(status) && status >= 100 && status <= 599) {
			return status;
		}
	}
	return undefined;
}

/** 文案里带标记的状态码：任一条落在 FATAL_CODES 就判 fatal。 */
function markedFatal(reason: string): boolean {
	for (const match of reason.matchAll(MARKED_CODE)) {
		if (FATAL_CODES.has(Number(match[1]))) return true;
	}
	return false;
}

/**
 * 判一次失败值不值得重试。错误对象自带状态码时以它为准；
 * 判不出来的一律 transient：宁可多试一次，也不把一次偶发网络抖动当成永久故障。
 */
export function classifyFailure(error: unknown): FailureKind {
	const status = statusOf(error);
	if (status !== undefined) {
		return FATAL_CODES.has(status) ? "fatal" : "transient";
	}
	const reason = reasonOf(error);
	return markedFatal(reason) || FATAL_TEXT.test(reason) ? "fatal" : "transient";
}
