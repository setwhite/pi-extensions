import type { PageEntry } from "../pages/index.ts";
import type { ViewEntry } from "./types.ts";

/** 会话条目进页的唯一映射：工具结果用工具名，其余用条目种类。 */
export function pageEntryOf(entry: ViewEntry): PageEntry {
	return {
		index: entry.rawIndex + 1,
		role:
			entry.plan.kind === "toolResult"
				? (entry.toolName ?? "tool")
				: entry.plan.kind,
		content: entry.text,
		...(entry.command === undefined ? {} : { tool: entry.command }),
	};
}
