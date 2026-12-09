import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** 宿主的按需发现入口；deferred 模式下必须处于激活集。 */
const LOADER_TOOL = "tool_search";

/** deferred 依赖宿主内置 tool_search；缺失时直接激活本扩展工具，行为等价 eager。 */
export function activateDeferred(
	pi: ExtensionAPI,
	toolNames: readonly string[],
): void {
	const active = pi.getActiveTools();
	if (pi.getAllTools().some((tool) => tool.name === LOADER_TOOL)) {
		if (!active.includes(LOADER_TOOL))
			pi.setActiveTools([...active, LOADER_TOOL]);
		return;
	}
	console.warn(
		`[pi-web-search-lite] activation is "deferred" but the host does not provide ${LOADER_TOOL}; activated the tools directly at session start.`,
	);
	const missing = toolNames.filter((name) => !active.includes(name));
	if (missing.length > 0) pi.setActiveTools([...active, ...missing]);
}
