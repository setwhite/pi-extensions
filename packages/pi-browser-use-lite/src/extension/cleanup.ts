import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Bridge } from "../bridge/index.ts";
import type { ResolvedConfig } from "../config/index.ts";
import type { SessionTarget } from "../tools/exec/index.ts";
import { extensionConnected, sessionKeyOf } from "./session.ts";

/**
 * 会话结束时按配置清掉本会话开的标签。清不掉要说出来：吞掉失败，用户只会看到标签留着。
 * 没建过 target 时只有扩展连着才可能有东西要清；两样都没有就跳过，
 * 否则唯一的结局是等满 5 秒超时，再把一句无从补救的提示推给用户。
 */
export async function cleanupTabs(
	bridge: Bridge,
	config: ResolvedConfig,
	target: SessionTarget,
	ctx: ExtensionContext,
): Promise<void> {
	if (target.get() === undefined && !(await extensionConnected(bridge))) return;
	try {
		await bridge.send(
			"automation.cleanup",
			{
				sessionKey: sessionKeyOf(ctx),
				closeOwnTabs: config.policy.closeOwnTabsOnExit,
			},
			{ timeoutMs: 5_000 },
		);
	} catch (cause) {
		ctx.ui.notify(
			`could not clean up the automation tabs: ${cause instanceof Error ? cause.message : String(cause)}`,
			"warning",
		);
	}
}
