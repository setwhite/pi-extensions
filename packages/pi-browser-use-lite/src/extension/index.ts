import {
	type ExtensionAPI,
	getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { Bridge } from "../bridge/index.ts";
import {
	completeChromeArgument,
	createChromeCommand,
} from "../commands/index.ts";
import { HOST_VERSION, loadConfig } from "../config/index.ts";
import { createSessionPolicy } from "../policy/index.ts";
import { createExecutors } from "../tools/exec/index.ts";
import { buildSurface } from "../tools/index.ts";
import { cleanupTabs } from "./cleanup.ts";
import { registerable, syncToolVisibility } from "./register.ts";
import { reloadState, sessionKeyOf } from "./session.ts";
import { createTargetHolder } from "./target.ts";

export function createExtension(pi: ExtensionAPI): void {
	const config = loadConfig(getAgentDir());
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
		target,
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
			const ui = {
				hasUI: ctx.hasUI,
				select: (title: string, options: string[]) =>
					ctx.ui.select(title, options),
				confirm: (title: string, message: string) =>
					ctx.ui.confirm(title, message),
			};
			ctx.ui.notify(
				await chrome.run(args, { ui, sessionKey: sessionKeyOf(ctx) }),
			);
			syncToolVisibility(pi, policy, toolNames);
		},
	});

	pi.on("session_start", async (event, ctx) => {
		const id = sessionKeyOf(ctx);
		const saved = reloadState.get(id);
		reloadState.delete(id);
		const restored = event.reason === "reload" ? saved : undefined;
		policy.authorize(restored?.authorized ?? config.policy.authorizeOnStart);
		if (restored?.targetId !== undefined) target.set(restored.targetId);
		else target.clear();
		syncToolVisibility(pi, policy, toolNames);
		// 先起桥，给扩展留出第一次轮询的时间；授权与首个工具调用不再和它抢跑。
		await bridge.start();
	});

	pi.on("session_shutdown", async (event, ctx) => {
		const reload = event.reason === "reload";
		if (reload)
			reloadState.set(sessionKeyOf(ctx), {
				authorized: policy.authorized,
				targetId: target.get(),
			});
		policy.endSession();
		try {
			if (!reload) await cleanupTabs(bridge, config, target, ctx);
		} finally {
			await bridge.stop();
		}
	});
}
