/**
 * `chrome_see`：读页面。快照四个模式、深查、日志三条路。
 * 元素个数与正文上限在扩展侧裁；元素清单的字符预算在这里裁，
 * 因为只有这里知道每一行最后长什么样。
 */

import {
	limitElements,
	logsText,
	type Snapshot,
	snapshotText,
} from "../../format/index.ts";
import { classify, errorInfo } from "../errors.ts";
import {
	CONTENT_LIMIT,
	jsonResult,
	okResult,
	type ToolResult,
} from "../result.ts";
import { SEE_MODES } from "../schema.ts";
import { call, ExecError, type RunContext, tabParams } from "./common.ts";

export type SeeMode = (typeof SEE_MODES)[number];
export type Query = string | string[];

/** 快照查找参数。字符串值表示只给 mode 的简写。 */
export interface ObserveInput {
	mode?: SeeMode;
	query?: Query;
	selector?: string;
	offset?: number;
	limit?: number;
}

export type Observe = SeeMode | ObserveInput;

/** `chrome_see` 的参数。日志与快照共用。 */
export interface SeeParams extends ObserveInput {
	since?: "action";
	ref?: string;
	logs?: "console" | "network";
	request?: string;
	clear?: boolean;
	tab?: string;
}

/** 校验 `see` 并归一成快照字段；单动作与 batch 预检共用。 */
export function parseObserve(value: unknown): ObserveInput | undefined {
	if (value === undefined) return undefined;
	if (typeof value === "string") {
		if (!SEE_MODES.some((mode) => mode === value))
			throw new ExecError(
				errorInfo("bad_args", `see must be one of ${SEE_MODES.join(", ")}`),
			);
		return { mode: value as SeeMode };
	}
	if (!isRecord(value))
		throw new ExecError(
			errorInfo("bad_args", "see must be a mode or an object"),
		);
	const unexpected = Object.keys(value).find(
		(key) => !["mode", "query", "selector", "offset", "limit"].includes(key),
	);
	if (unexpected !== undefined)
		throw new ExecError(
			errorInfo("bad_args", `see does not take ${unexpected}`),
		);
	const mode = value.mode;
	if (
		mode !== undefined &&
		(typeof mode !== "string" || !SEE_MODES.some((item) => item === mode))
	)
		throw new ExecError(
			errorInfo("bad_args", `see mode must be one of ${SEE_MODES.join(", ")}`),
		);
	if (value.query !== undefined) assertQuery(value.query);
	const selector = value.selector;
	if (
		selector !== undefined &&
		(typeof selector !== "string" || selector.trim() === "")
	)
		throw new ExecError(
			errorInfo("bad_args", "see selector must be a non-empty string"),
		);
	if (value.offset !== undefined || value.limit !== undefined) {
		const offset = value.offset ?? 0;
		const limit = value.limit ?? 1;
		if (
			mode !== "text" ||
			selector !== undefined ||
			!Number.isSafeInteger(offset) ||
			(offset as number) < 0 ||
			!Number.isSafeInteger(limit) ||
			(limit as number) < 1
		)
			throw new ExecError(
				errorInfo("bad_args", "use mode=text with offset >= 0 and limit >= 1"),
			);
	}
	return {
		...(mode === undefined ? {} : { mode: mode as SeeMode }),
		...(value.query === undefined ? {} : { query: value.query as Query }),
		...(selector === undefined ? {} : { selector }),
		...(value.offset === undefined ? {} : { offset: value.offset as number }),
		...(value.limit === undefined ? {} : { limit: value.limit as number }),
	};
}

function assertQuery(query: unknown): asserts query is Query {
	if (typeof query === "string") return;
	if (
		Array.isArray(query) &&
		query.length > 0 &&
		query.every((item) => typeof item === "string")
	)
		return;
	throw new ExecError(
		errorInfo("bad_args", "query must be a string or non-empty string array"),
	);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 日志条数不进 details：正文里已经数过。 */
export async function runSee(
	ctx: RunContext,
	params: SeeParams,
	timeoutMs?: number,
): Promise<ToolResult> {
	const hasLogs = params.logs !== undefined;
	const hasRequest = params.request !== undefined;
	if (
		params.since !== undefined &&
		(params.since !== "action" || params.logs !== "network" || hasRequest)
	)
		throw new ExecError(
			errorInfo("bad_args", "since: action needs a network list"),
		);
	if (params.offset !== undefined || params.limit !== undefined) {
		const { offset = 0, limit = 1 } = params;
		if (
			params.mode !== "text" ||
			params.ref !== undefined ||
			params.selector !== undefined ||
			!Number.isSafeInteger(offset) ||
			offset < 0 ||
			!Number.isSafeInteger(limit) ||
			limit < 1
		)
			throw new ExecError(
				errorInfo("bad_args", "use mode=text with offset >= 0 and limit >= 1"),
			);
	}
	if (params.query !== undefined) assertQuery(params.query);
	const hasSnapshot = [
		params.mode,
		params.logs === "network" && !hasRequest ? undefined : params.query,
		params.ref,
		params.selector,
	].some((value) => value !== undefined);
	if ((hasLogs || hasRequest) && hasSnapshot)
		throw new ExecError(
			errorInfo("bad_args", "choose a snapshot or logs, not both"),
		);
	if (params.clear !== undefined && (!hasLogs || hasRequest))
		throw new ExecError(errorInfo("bad_args", "clear needs a log list"));
	if (hasRequest && params.logs === "console")
		throw new ExecError(
			errorInfo("bad_args", "request is only for network logs"),
		);
	if (hasLogs || hasRequest) return runLogs(ctx, params, timeoutMs);

	const snapshot = await snapshotOf(ctx, params, timeoutMs);
	const queryOnly =
		snapshot.mode === "refs" &&
		params.query !== undefined &&
		params.query !== "" &&
		!snapshot.element;
	return okResult(snapshotText(snapshot, queryOnly), detailsOf(snapshot));
}

/**
 * 取一次快照。`chrome_act` 的 `see` 也走这条，附在动作之后。
 * 元素与正文的上限取配置，不由单次调用覆盖。
 */
export async function snapshotOf(
	ctx: RunContext,
	params: SeeParams,
	timeoutMs?: number,
): Promise<Snapshot> {
	const snapshot = (await call(
		ctx,
		"page.snapshot",
		{
			...(await tabParams(ctx, params.tab, timeoutMs)),
			...snapshotOptions(ctx, params.mode ?? "refs"),
			query: params.query,
			...(params.offset === undefined ? {} : { offset: params.offset }),
			...(params.limit === undefined ? {} : { limit: params.limit }),
			ref: params.ref,
			selector: params.selector,
		},
		timeoutMs,
	)) as Snapshot;
	return withElementBudget(snapshot, ctx.deps.config.output.refsChars);
}

export function snapshotOptions(ctx: RunContext, mode: SeeMode) {
	const { maxElements, textChars } = ctx.deps.config.output;
	return { mode, maxElements, textChars };
}

/** 随动作发给扩展的快照参数。带 selector 时改走外部 page.snapshot。 */
export function observeSnapshotRequest(ctx: RunContext, observe: ObserveInput) {
	return {
		...snapshotOptions(ctx, observe.mode ?? "refs"),
		...(observe.query === undefined ? {} : { query: observe.query }),
		...(observe.offset === undefined ? {} : { offset: observe.offset }),
		...(observe.limit === undefined ? {} : { limit: observe.limit }),
	};
}

/** 动作或标签切换后附一次快照。动作已成功时，快照失败不反过来判失败。 */
export async function appendObserve(
	ctx: RunContext,
	lines: string[],
	details: Record<string, unknown>,
	options: {
		observe: unknown;
		tab?: string;
		response?: Record<string, unknown>;
	},
): Promise<void> {
	const observe = parseObserve(options.observe);
	if (observe === undefined) return;
	try {
		const response = options.response ?? {};
		if (typeof response.snapshotError === "string")
			throw new Error(response.snapshotError);
		const inline =
			observe.selector === undefined && response.snapshot !== undefined
				? withElementBudget(
						response.snapshot as Snapshot,
						ctx.deps.config.output.refsChars,
					)
				: undefined;
		const snapshot =
			inline ?? (await snapshotOf(ctx, { ...observe, tab: options.tab }));
		lines.push("", snapshotText(snapshot));
		details.snapshot = { mode: observe.mode ?? "refs" };
	} catch (cause) {
		const error = cause instanceof ExecError ? cause.info : classify(cause);
		lines.push(`snapshot unavailable: ${error.message}`);
		details.snapshotError = error.message;
	}
}

/**
 * 元素清单按 `output.refsChars` 裁一遍，剪过就补一行 hint。
 * 不补的话模型会把「只看到 40 个」当成「页面只有 40 个」，漏掉被裁掉的元素。
 */
export function withElementBudget(
	snapshot: Snapshot,
	refsChars: number,
): Snapshot {
	if (snapshot.elements === undefined) return snapshot;
	const limited = limitElements(snapshot.elements, refsChars);
	if (limited.omitted === 0) return snapshot;
	return {
		...snapshot,
		elements: limited.elements,
		hints: [
			...(snapshot.hints ?? []),
			`${limited.omitted} more elements omitted (output.refsChars=${refsChars}); narrow with query`,
		],
	};
}

/** 日志：console、network 列表、单条请求详情。`clear` 读完就清。 */
async function runLogs(
	ctx: RunContext,
	params: SeeParams,
	timeoutMs?: number,
): Promise<ToolResult> {
	const tab = await tabParams(ctx, params.tab, timeoutMs);
	if (params.request !== undefined) {
		const record = await call(
			ctx,
			"page.network.get",
			{ ...tab, requestId: params.request },
			timeoutMs,
		);
		return jsonResult(record, { logs: "network" });
	}
	const logs = params.logs ?? "console";
	const result = (await call(
		ctx,
		logs === "console" ? "page.console.list" : "page.network.list",
		{
			...tab,
			clear: params.clear === true,
			...(params.since === undefined ? {} : { since: params.since }),
			...(params.query === undefined ? {} : { query: params.query }),
		},
		timeoutMs,
	)) as { records?: unknown[]; note?: string };
	const records = result.records ?? [];
	return okResult(logsText(logs, records, result.note, CONTENT_LIMIT), {
		logs,
		count: records.length,
	});
}

/** details 只带该模式有意义的字段，形状按 SPEC-0001 的结果信封表。 */
function detailsOf(snapshot: Snapshot): Record<string, unknown> {
	const details: Record<string, unknown> = {
		mode: snapshot.mode,
		url: snapshot.url,
		title: snapshot.title,
	};
	if (snapshot.tabId !== undefined) details.tabId = snapshot.tabId;
	if (snapshot.elements !== undefined) details.elements = snapshot.elements;
	if (snapshot.text !== undefined) details.text = snapshot.text;
	if (snapshot.mode === "changes") details.changes = snapshot.changes;
	if (snapshot.nextOffset !== undefined)
		details.nextOffset = snapshot.nextOffset;
	if (snapshot.truncated === true) details.truncated = true;
	return details;
}
