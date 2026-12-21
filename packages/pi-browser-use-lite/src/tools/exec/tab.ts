/**
 * `chrome_tab`：列本会话窗口的标签、开新标签、切、关。
 * `tab` 参数在这里解析成标签 id，命中 0 个或多个都在这里报错。
 */

import { shortUrl, type TabInfo, tabsText } from "../../format/index.ts";
import { errorInfo } from "../errors.ts";
import { okResult, type ToolResult } from "../result.ts";
import {
	call,
	ExecError,
	listTabs,
	type RunContext,
	resolveTabId,
	targetIdOf,
} from "./common.ts";

/** `chrome_tab` 的参数。 */
export interface TabParams {
	action: "list" | "new" | "switch" | "close";
	tab?: string;
	url?: string;
}

export async function runTab(
	ctx: RunContext,
	params: TabParams,
): Promise<ToolResult> {
	switch (params.action) {
		case "list": {
			const tabs = await listTabs(ctx);
			return okResult(tabsText(tabs), { tabs });
		}
		case "new": {
			const result = (await call(ctx, "tab.new", {
				url: params.url,
			})) as TabInfo;
			const id = targetIdOf(result);
			if (id !== undefined) ctx.deps.target.set(id);
			return okResult(
				`ok: new ${[id, shortUrl(result?.url ?? "")].filter(Boolean).join(" ")}`.trim(),
				{ result },
			);
		}
		case "switch": {
			const tabId = await requireTab(ctx, "switch", params.tab);
			const result = await call(ctx, "tab.activate", { tabId });
			ctx.deps.target.set(tabId);
			return okResult(`ok: switch ${tabId}`, { result });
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
