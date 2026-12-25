import { evaluate, executeScriptWithFallback } from "../input/debugger.js";
import { installPageHelpers } from "./helpers.js";

/** `data` 字段的字符上限。超了省略，让调用方改走截屏。 */
const DATA_LIMIT = 100;

const HELPERS = "globalThis.__piHelpers";

/**
 * 在页面 MAIN world 求值。辅助函数先注入，表达式再经 CDP 求值。
 * @param {object} params
 * @param {number} params.tabId 标签 id
 * @param {string} params.js 要执行的源码
 * @param {number} [params.timeoutMs] 包括等待 Promise 的求值期限
 * @returns {Promise<{ value: unknown, note?: string }>} 结果值；`note` 是要转给模型的一行提示
 */
export async function evaluatePage({ tabId, js, timeoutMs } = {}) {
	if (typeof js !== "string" || js.trim() === "")
		throw new Error("bad_args: js must be a non-empty string");
	await executeScriptWithFallback({
		tabId,
		func: installPageHelpers,
		world: "MAIN",
	});
	if (timeoutMs === undefined)
		return omitLongData(unwrap(await run(tabId, js)));
	if (
		!Number.isSafeInteger(timeoutMs) ||
		timeoutMs <= 0 ||
		timeoutMs > 2_147_483_647
	)
		throw new Error("bad_args: invalid eval timeoutMs");
	// CDP 的 timeout 管同步执行，awaitPromise 仍可能一直挂起。
	const expired = new Error(`timeout: eval exceeded ${timeoutMs}ms`);
	let timer;
	try {
		const value = await Promise.race([
			run(tabId, js, timeoutMs),
			new Promise((_, reject) => {
				timer = setTimeout(() => reject(expired), timeoutMs);
			}),
		]);
		return omitLongData(unwrap(value));
	} catch (error) {
		if (
			/execution was terminated|execution timed out/i.test(errorMessage(error))
		)
			throw expired;
		throw error;
	} finally {
		clearTimeout(timer);
	}
}

/**
 * 先按表达式求值；页面报 SyntaxError 时改按语句求值。
 * 语句里没有 `return` 就取最后一句的值，与控制台一致。
 * @returns {Promise<unknown>} 页面给的值
 */
async function run(tabId, js, timeoutMs) {
	try {
		return await evaluate(tabId, wrap(js, false), {
			awaitPromise: true,
			timeoutMs,
		});
	} catch (error) {
		if (!/SyntaxError/.test(errorMessage(error))) throw error;
		if (/\breturn\b/.test(js))
			return evaluate(tabId, wrap(js, true), { awaitPromise: true, timeoutMs });
		return evaluate(tabId, js, {
			awaitPromise: true,
			replMode: true,
			timeoutMs,
		});
	}
}

/**
 * 包成顺带整形的一层。语句体里的返回值要自己写 `return`。
 * @param {string} js 要执行的源码
 * @param {boolean} statement 是否按语句体包
 * @returns {string} 送进 `Runtime.evaluate` 的表达式
 */
function wrap(js, statement) {
	const body = statement ? `(async () => { ${js} })()` : `(${js})`;
	return `(async () => ${HELPERS}.stringify(await ${body}))()`;
}

/**
 * 解开页面里的标记。
 * @param {unknown} value 页面给的值
 * @returns {unknown} 给调用方的值
 */
function unwrap(value) {
	if (!value || typeof value !== "object") return value;
	if (value.kind === "undefined") return undefined;
	if (value.kind === "rect")
		return {
			x: value.x,
			y: value.y,
			width: value.width,
			height: value.height,
		};
	if (value.kind === "error")
		throw new Error(`page_error: ${value.name}: ${value.message}`);
	return value;
}

/**
 * `data` 字段多是 base64 图片，超上限就省掉并给提示。
 * @param {unknown} value 解包后的值
 * @returns {{ value: unknown, note?: string }}
 */
function omitLongData(value) {
	if (!value || typeof value !== "object" || Array.isArray(value))
		return { value };
	const data = value.data;
	if (typeof data !== "string" || [...data].length <= DATA_LIMIT)
		return { value };
	const kept = { ...value };
	delete kept.data;
	return {
		value: kept,
		note: `data omitted (${[...data].length} chars); use chrome_vision to look at images`,
	};
}

function errorMessage(error) {
	return error instanceof Error ? error.message : String(error);
}
