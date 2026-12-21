/**
 * `chrome_see`：读页面。快照四个模式、深查、日志三条路。
 * 元素个数与正文上限在扩展侧裁；元素清单的字符预算在这里裁，
 * 因为只有这里知道每一行最后长什么样。
 */

import {
	limitElements,
	type Snapshot,
	shortUrl,
	snapshotText,
} from "../../format/index.ts";
import { errorInfo } from "../errors.ts";
import { jsonResult, okResult, type ToolResult } from "../result.ts";
import { call, ExecError, type RunContext, tabParams } from "./common.ts";

/** `chrome_see` 的参数。日志与快照共用。 */
export interface SeeParams {
	mode?: "refs" | "text" | "changes" | "full";
	query?: string;
	offset?: number;
	limit?: number;
	since?: "action";
	ref?: string;
	selector?: string;
	logs?: "console" | "network";
	request_id?: string;
	clear?: boolean;
	tab?: string;
}

/** 日志条数不进 details：正文里已经数过。 */
export async function runSee(
	ctx: RunContext,
	params: SeeParams,
	timeoutMs?: number,
): Promise<ToolResult> {
	const hasLogs = params.logs !== undefined;
	const hasRequest = params.request_id !== undefined;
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
			errorInfo("bad_args", "request_id is only for network logs"),
		);
	if (hasLogs || hasRequest) return runLogs(ctx, params, timeoutMs);

	const snapshot = await snapshotOf(ctx, params, timeoutMs);
	const queryOnly =
		snapshot.mode === "refs" && !!params.query && !snapshot.element;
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

export function snapshotOptions(
	ctx: RunContext,
	mode: NonNullable<SeeParams["mode"]>,
) {
	const { maxElements, textChars } = ctx.deps.config.output;
	return { mode, maxElements, textChars };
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
	if (params.request_id !== undefined) {
		const record = await call(
			ctx,
			"page.network.get",
			{ ...tab, requestId: params.request_id },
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
	const records = (result.records ?? []).map((record) => {
		if (
			logs !== "network" ||
			!record ||
			typeof record !== "object" ||
			!("url" in record) ||
			typeof record.url !== "string"
		)
			return record;
		return { ...record, url: shortUrl(record.url) };
	});
	return jsonResult(
		{ records, note: result.note },
		{ logs, count: records.length },
	);
}

/** details 只带该模式有意义的字段，形状按 SPEC-0001 的结果信封表。 */
function detailsOf(snapshot: Snapshot): Record<string, unknown> {
	const details: Record<string, unknown> = {
		mode: snapshot.mode,
		url: snapshot.url,
		title: snapshot.title,
	};
	if (snapshot.mode === "refs" || snapshot.mode === "full")
		details.elements = snapshot.elements;
	if (snapshot.mode === "text" || snapshot.mode === "full")
		details.text = snapshot.text;
	if (snapshot.mode === "changes") details.changes = snapshot.changes;
	if (snapshot.nextOffset !== undefined)
		details.nextOffset = snapshot.nextOffset;
	if (snapshot.truncated === true) details.truncated = true;
	return details;
}
