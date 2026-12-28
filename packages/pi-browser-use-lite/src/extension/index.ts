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
import { createBrowser, denied } from "../tools/index.ts";
import { cleanupTabs } from "./cleanup.ts";
import { syncToolVisibility } from "./register.ts";
import { reloadState, sessionKeyOf } from "./session.ts";
import { createTargetHolder } from "./target.ts";

const STATUS_KEY = "pi-browser-use-lite";

export function createExtension(
	pi: ExtensionAPI,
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
	const browser = createBrowser({ bridge, config, target });
	const chrome = createChromeCommand({
		policy,
		bridge,
		hostVersion: HOST_VERSION,
		target,
	});
	let active: string | undefined;
	let access = new AbortController();
	const tool = browser.definition;
	pi.registerTool<typeof tool.parameters>({
		...tool,
		defaultActive: config.policy.authorizeOnStart,
		executionMode: "sequential",
		async execute(_id, params, signal, _update, ctx) {
			const denial = policy.check();
			if (denial) return denied(denial);
			const sessionKey = sessionKeyOf(ctx);
			if (sessionKey !== active)
				return denied({
					class: "locked",
					message: "inactive browser session",
					hint: "",
				});
			return browser.execute(params, {
				sessionKey,
				images: ctx.model?.input.includes("image") === true,
				signal: signal
					? AbortSignal.any([signal, access.signal])
					: access.signal,
			});
		},
	});
	function sync(ctx: ExtensionContext) {
		if (!policy.authorized) access.abort();
		else if (access.signal.aborted) access = new AbortController();
		syncToolVisibility(pi, tool.name, policy.authorized);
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
			if (args.trim() && sessionKeyOf(ctx) !== active)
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
		browser.startSession();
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
