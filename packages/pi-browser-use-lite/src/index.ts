/**
 * pi-browser-use-lite — Pi 扩展入口。
 * 配置损坏或工具名非法时启动即抛错（fail fast，不静默退化成空扩展）。
 */

import type {
	ExtensionAPI,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Bridge } from "./bridge/index.ts";
import {
	completeChromeArgument,
	createChromeCommand,
} from "./commands/index.ts";
import { agentDir, HOST_VERSION, loadConfig } from "./config/index.ts";
import { createSessionPolicy, type SessionPolicy } from "./policy/index.ts";
import {
	createExecutors,
	type Executors,
	type SessionTarget,
} from "./tools/exec/index.ts";
import { buildSurface, type SurfaceTool } from "./tools/index.ts";
import { errorResult } from "./tools/result.ts";

export default function piBrowserUseLite(pi: ExtensionAPI): void {
	const config = loadConfig(agentDir());
	const policy = createSessionPolicy(config.policy);
	const bridge = new Bridge({
		port: config.bridge.port,
		hostVersion: HOST_VERSION,
	});
	// 本会话的自动化 target：navigate 与 tab.new 成功后写，/chrome status 读。
	const target = createTargetHolder();
	const chrome = createChromeCommand({
		policy,
		bridge,
		hostVersion: HOST_VERSION,
		targetId: () => target.get(),
	});
	const executors = createExecutors({ bridge, config, target });

	const surface = buildSurface(config.tools, config.guidance);
	const toolNames = surface.map((tool) => tool.name);
	for (const tool of surface) {
		// 未授权时不注册为活动工具：模型工具表与 codemode 的 ALL_TOOLS 里都不会出现。
		pi.registerTool({
			...registerable(tool, policy, executors),
			defaultActive: config.policy.authorizeOnStart,
		});
	}

	pi.registerCommand("chrome", {
		description: "authorize the tools, or report the bridge state",
		getArgumentCompletions: completeChromeArgument,
		handler: async (args, ctx) => {
			ctx.ui.notify(await chrome.run(args));
			syncToolVisibility(pi, policy, toolNames);
		},
	});

	pi.on("session_start", async () => {
		// 先起桥，给扩展留出第一次轮询的时间；授权与首个工具调用不再和它抢跑。
		await bridge.start();
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		// 没建过 target 时只有扩展连着才可能有东西要清。两样都没有就跳过：
		// 那条命令唯一的结局是等满 5 秒超时，再把一句无从补救的提示推给用户。
		if (target.get() !== undefined || (await extensionConnected(bridge))) {
			// 会话结束时按配置清掉本会话开的标签。清不掉要说出来：吞掉失败，用户只会看到标签留着。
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
		policy.endSession();
		await bridge.stop();
	});
}

/**
 * 授权状态决定工具是否可见。off 时把本包的工具摘出活动集，
 * 模型工具表、codemode 描述与 `ALL_TOOLS` 一起消失；on 时挂回去。
 */
function syncToolVisibility(
	pi: ExtensionAPI,
	policy: SessionPolicy,
	names: readonly string[],
): void {
	const active = new Set(pi.getActiveTools());
	for (const name of names) {
		if (policy.authorized) active.add(name);
		else active.delete(name);
	}
	pi.setActiveTools([...active]);
}

/**
 * 工具定义补上执行器。
 * 策略拒绝走结果而不是抛出：SDK 会把抛出的错误换成 details 为 {} 的结果，SPEC-0001 要的 details.error 就丢了。
 */
function registerable(
	tool: SurfaceTool,
	policy: SessionPolicy,
	executors: Executors,
): ToolDefinition {
	return {
		...tool,
		execute: async (_toolCallId, params, signal, _onUpdate, ctx) => {
			const denial = policy.check();
			if (denial) return errorResult(denial);
			return await executors.execute(
				tool.id,
				params,
				sessionKeyOf(ctx),
				signal,
			);
		},
	};
}

/**
 * 扩展此刻连没连着。client 模式本地看不到扩展：轮询打在 owner 那边，
 * `bridge.connected` 在本进程永远是 false，得由 describe 去问 owner。
 */
async function extensionConnected(bridge: Bridge): Promise<boolean> {
	if (bridge.connected) return true;
	return (await bridge.describe()).connected;
}

/** 本会话的 key：扩展按它分 target 台账。 */
function sessionKeyOf(ctx: {
	sessionManager: { getSessionId(): string };
}): string {
	return ctx.sessionManager.getSessionId();
}

/** 会话 target 的持有者。执行器写，命令读。 */
function createTargetHolder(): SessionTarget {
	let id: number | undefined;
	return {
		get: () => id,
		set: (next: number) => {
			id = next;
		},
	};
}
