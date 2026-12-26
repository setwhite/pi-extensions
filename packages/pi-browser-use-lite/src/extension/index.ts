import {
	type ExtensionAPI,
	type ExtensionContext,
	getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { Bridge } from "../bridge/index.ts";
import {
	completeChromeArgument,
	createChromeCommand,
} from "../commands/index.ts";
import { HOST_VERSION, loadConfig } from "../config/index.ts";
import { createSessionPolicy } from "../policy/index.ts";
import { browserTool } from "../tools/browser/compact.ts";
import { createRefs } from "../tools/browser/refs.ts";
import { type Outcome, runBrowser } from "../tools/browser/run.ts";
import { createExecutors } from "../tools/exec/index.ts";
import { buildSurface } from "../tools/index.ts";
import { errorResult } from "../tools/result.ts";
import { cleanupTabs } from "./cleanup.ts";
import { registerable, syncToolVisibility } from "./register.ts";
import { reloadState, sessionKeyOf } from "./session.ts";
import { createTargetHolder } from "./target.ts";

const STATUS_KEY = "pi-browser-use-lite";

export function createExtension(
	pi: ExtensionAPI,
	mode: "browser" | "legacy" = "browser",
	BridgeType: typeof Bridge = Bridge,
): void {
	const config = loadConfig(getAgentDir());
	const policy = createSessionPolicy(config.policy);
	const bridge = new BridgeType({
		port: config.bridge.port,
		hostVersion: HOST_VERSION,
	});
	// 本会话的自动化 target：navigate 与 tab.new 成功后写，/chrome status 读。
	const target = createTargetHolder();
	const outcome: Outcome = {};
	const refs = createRefs();
	const chrome = createChromeCommand({
		policy,
		bridge,
		hostVersion: HOST_VERSION,
		target,
	});
	let active: string | undefined;
	let access = new AbortController();
	const toolNames: string[] = [];
	if (mode === "legacy") {
		const executors = createExecutors({ bridge, config, target });
		for (const tool of buildSurface(config.tools, config.guidance)) {
			toolNames.push(tool.name);
			pi.registerTool({
				...registerable(tool, policy, executors),
				defaultActive: config.policy.authorizeOnStart,
			});
		}
	} else {
		const tool = browserTool(config.tools);
		toolNames.push(tool.name);
		pi.registerTool<typeof tool.parameters>({
			...tool,
			defaultActive: config.policy.authorizeOnStart,
			executionMode: "sequential",
			async execute(_id, params, signal, _update, ctx) {
				const denial = policy.check();
				if (denial) return errorResult(denial);
				const sessionKey = sessionKeyOf(ctx);
				if (sessionKey !== active)
					return errorResult({
						class: "locked",
						message: "inactive browser session",
						hint: "",
					});
				return runBrowser(
					{
						bridge,
						config,
						target,
						outcome,
						refs,
						sessionKey,
						signal: signal
							? AbortSignal.any([signal, access.signal])
							: access.signal,
					},
					params,
				);
			},
		});
	}
	function sync(ctx: ExtensionContext) {
		if (!policy.authorized) access.abort();
		else if (access.signal.aborted) access = new AbortController();
		syncToolVisibility(pi, policy, toolNames);
		if (ctx.hasUI)
			ctx.ui.setStatus(
				STATUS_KEY,
				policy.authorized ? "chrome on" : "chrome off",
			);
	}

	pi.registerCommand("chrome", {
		description: "toggle browser control, show status, or attach a window",
		getArgumentCompletions: completeChromeArgument,
		handler: async (args, ctx) => {
			if (args.trim() && sessionKeyOf(ctx) !== active && mode !== "legacy")
				throw new Error("inactive browser session");
			const ui = {
				hasUI: ctx.hasUI,
				select: (title: string, options: string[]) =>
					ctx.ui.select(title, options),
				confirm: (title: string, message: string) =>
					ctx.ui.confirm(title, message),
			};
			const message = await chrome.run(args, {
				ui,
				sessionKey: sessionKeyOf(ctx),
			});
			if (message === undefined) sync(ctx);
			else ctx.ui.notify(message);
		},
	});

	pi.on("session_start", async (event, ctx) => {
		const id = sessionKeyOf(ctx);
		active = id;
		const saved = reloadState.get(id);
		reloadState.delete(id);
		const restored = event.reason === "reload" ? saved : undefined;
		policy.authorize(restored?.authorized ?? config.policy.authorizeOnStart);
		if (restored?.targetId !== undefined) target.set(restored.targetId);
		else target.clear();
		outcome.unconfirmed = undefined;
		sync(ctx);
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
		active = undefined;
		policy.endSession();
		access.abort();
		if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, undefined);
		try {
			if (!reload) await cleanupTabs(bridge, config, target, ctx);
		} finally {
			await bridge.stop();
		}
	});
}
