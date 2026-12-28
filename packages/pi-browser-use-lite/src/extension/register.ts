import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** 未授权时工具不在活动集里，模型工具表、codemode 描述与 `ALL_TOOLS` 都看不到它。 */
export function syncToolVisibility(
	pi: ExtensionAPI,
	name: string,
	visible: boolean,
): void {
	const active = new Set(pi.getActiveTools());
	if (visible) active.add(name);
	else active.delete(name);
	pi.setActiveTools([...active]);
}
