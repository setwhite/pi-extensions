import {
	type ExtensionAPI,
	getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { loadConfig } from "../config/index.ts";
import { createFetchTool, createSearchTool } from "../tools/index.ts";
import { activateDeferred } from "./activate.ts";
import { cleanupSpill } from "./spill.ts";

export function createExtension(pi: ExtensionAPI): void {
	const config = loadConfig({ agentDir: getAgentDir() });
	const deferred = config.activation === "deferred";

	if (config.context.spillToFile) cleanupSpill(config.spillRoot);
	const exposure = deferred ? "deferred" : "direct";

	const toolNames: string[] = [];
	if (config.tools.web_search.enabled) {
		toolNames.push(config.tools.web_search.name);
		pi.registerTool({
			...createSearchTool(config),
			exposure,
			defaultActive: !deferred,
		});
	}
	if (config.tools.web_fetch.enabled) {
		toolNames.push(config.tools.web_fetch.name);
		pi.registerTool({
			...createFetchTool(config),
			exposure,
			defaultActive: !deferred,
		});
	}

	if (deferred) {
		// 动作方法（getAllTools / setActiveTools）在扩展加载期会抛「runtime not initialized」，只能在会话开始后调用
		pi.on("session_start", () => activateDeferred(pi, toolNames));
	}
}
