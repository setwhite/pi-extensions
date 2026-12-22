/**
 * `chrome_tab`：列本会话窗口的标签、开新标签、切、关。
 * `tab` 参数在这里解析成标签 id，命中 0 个或多个都在这里报错。
 */

import { type TabInfo, tabLine, tabsText } from "../../format/index.ts";
import { errorInfo } from "../errors.ts";
import { okResult, type ToolResult } from "../result.ts";
import {
	call,
	ExecError,
	navigateTimeoutMs,
	type RunContext,
	resolveTabId,
	targetIdOf,
} from "./common.ts";
import { appendObserve, type Observe, parseObserve } from "./see.ts";

/** `chrome_tab` 的参数。 */
export interface TabParams {
	action: "list" | "new" | "switch" | "close";
	tab?: string;
	url?: string;
	see?: Observe;
}

export async function runTab(
	ctx: RunContext,
	params: TabParams,
): Promise<ToolResult> {
	const observe = parseObserve(params.see);
	if (
		observe !== undefined &&
		params.action !== "new" &&
		params.action !== "switch"
	)
		throw new ExecError(
			errorInfo("bad_args", `tab ${params.action} does not take see`),
		);
	switch (params.action) {
		case "list": {
			const result = (await call(ctx, "tab.list", {})) as {
				tabs?: TabInfo[];
				targetId?: number | null;
			};
			const tabs = result.tabs ?? [];
			const targetId =
				result.targetId === null
					? undefined
					: typeof result.targetId === "number"
						? result.targetId
						: ctx.deps.target.get();
			return okResult(tabsText(tabs, targetId), {
				tabs,
				...(targetId === undefined ? {} : { targetId }),
			});
		}
		case "new": {
			const { config } = ctx.deps;
			const result = (await call(
				ctx,
				"tab.new",
				{
					url: params.url,
					timeoutMs: config.timing.navigateTimeoutMs,
				},
				navigateTimeoutMs(config),
			)) as TabInfo;
			const id = targetIdOf(result);
			if (id !== undefined) ctx.deps.target.set(id);
			const lines = [`ok: new ${tabLine(result)}`];
			const details: Record<string, unknown> = { result };
			await appendObserve(ctx, lines, details, { observe: params.see });
			return okResult(lines.join("\n"), details);
		}
		case "switch": {
			const tabId = await requireTab(ctx, "switch", params.tab);
			const result = (await call(ctx, "tab.activate", { tabId })) as TabInfo;
			ctx.deps.target.set(tabId);
			const tab = result?.id === undefined ? { id: tabId } : result;
			const lines = [`ok: switch ${tabLine(tab)}`];
			const details: Record<string, unknown> = { result };
			await appendObserve(ctx, lines, details, {
				observe: params.see,
				tab: String(tabId),
			});
			return okResult(lines.join("\n"), details);
		}
		case "close": {
			const tabId = await requireTab(ctx, "close", params.tab);
			const result = await call(ctx, "tab.close", { tabId });
			if (ctx.deps.target.get() === tabId) ctx.deps.target.clear();
			return okResult(`ok: close ${tabId}`, { result });
		}
		default:
			throw new ExecError(
				errorInfo("bad_args", `unknown tab action: ${params.action}`),
			);
	}
}

/** `switch` 与 `close` 必须有 `tab`。 */
async function requireTab(
	ctx: RunContext,
	action: string,
	tab: string | undefined,
): Promise<number> {
	if (tab === undefined || tab.trim() === "")
		throw new ExecError(errorInfo("bad_args", `${action} needs tab`));
	return await resolveTabId(ctx, tab);
}
