import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { agentDir, type Config, dataDir } from "../config/index.ts";
import type { PageWriteTarget } from "../pages/index.ts";
import type { WiringOptions } from "./types.ts";

export function pagesDir(config: Config, options: WiringOptions): string {
	return config.pages.dir === ""
		? dataDir(agentDir(options.env))
		: config.pages.dir;
}

/** 页与 index 的落盘目标：当前会话、当前分支叶子与提示词模板。 */
export function pageTarget(
	config: Config,
	ctx: ExtensionContext,
	options: WiringOptions,
): PageWriteTarget {
	return {
		dir: pagesDir(config, options),
		sessionId: ctx.sessionManager.getSessionId(),
		branchLeafId: ctx.sessionManager.getLeafId() ?? "default",
		prompt: config.prompt,
	};
}
