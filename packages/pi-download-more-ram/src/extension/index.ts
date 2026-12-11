import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { loadConfig } from "../config/index.ts";
import { compact } from "./compact.ts";
import { triggerPrewarm } from "./prewarm.ts";
import { settle } from "./settle.ts";
import { clearStatus } from "./status.ts";
import { messageOf } from "./text.ts";
import type { State, WiringOptions } from "./types.ts";

export type { PreparedCompaction } from "../prewarm/index.ts";

export function createWiring(
	options: WiringOptions = {},
): (pi: ExtensionAPI) => void {
	return (pi) => {
		const state: State = {
			reportedConfig: false,
			skips: 0,
		};
		let escapeListener:
			| { signal: AbortSignal; unsubscribe: () => void }
			| undefined;
		const stopListeningForEscape = (): void => {
			escapeListener?.unsubscribe();
			escapeListener = undefined;
		};

		pi.on("session_start", (_event, ctx) => {
			stopListeningForEscape();
			state.config = undefined;
			state.configError = undefined;
			state.reportedConfig = false;
			ensureConfig(state, options, ctx);
			state.controller?.abortAll();
			state.controller = undefined;
			state.skips = 0;
			clearStatus(ctx);
		});

		pi.on("turn_end", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			await triggerPrewarm(state, ctx, event, options);
		});

		pi.on("agent_start", stopListeningForEscape);
		pi.on("agent_end", (_event, ctx) => {
			stopListeningForEscape();
			if (ctx.mode !== "tui" || state.config?.watermark.enabled !== true)
				return;

			// 提前监听，避免在其他收尾处理器尚未返回时漏掉 Esc。
			const controller = new AbortController();
			const unsubscribe = ctx.ui.onTerminalInput((data) => {
				if (isEscape(data)) controller.abort();
				return undefined;
			});
			escapeListener = { signal: controller.signal, unsubscribe };
		});
		pi.on("agent_settled", stopListeningForEscape);

		pi.on("agent_before_settle", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			return settle(state, ctx, event, options, escapeListener?.signal);
		});

		pi.on("session_before_compact", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			return compact(state, ctx, event, options);
		});

		pi.on("session_compact", (_event, ctx) => {
			state.controller?.abortAll();
			state.skips = 0;
			clearStatus(ctx);
		});

		const abort = (ctx: ExtensionContext): void => {
			stopListeningForEscape();
			state.controller?.abortAll();
			clearStatus(ctx);
		};
		pi.on("session_before_switch", (_event, ctx) => abort(ctx));
		pi.on("session_before_fork", (_event, ctx) => abort(ctx));
		pi.on("session_before_tree", (_event, ctx) => abort(ctx));
		pi.on("session_shutdown", (_event, ctx) => abort(ctx));
	};
}

export default createWiring();

function isEscape(data: string): boolean {
	// Pi 已拆分按键序列；只认无修饰的 Esc 按下或重复，不认松开。
	return (
		data === "\x1b" ||
		data === "\x1b[27;1;27~" ||
		(data.startsWith("\x1b[") &&
			/^27(?::\d*)?(?::\d+)?(?:;(?:1|65|129|193))?(?::[12])?u$/.test(
				data.slice(2),
			))
	);
}

function ensureConfig(
	state: State,
	options: WiringOptions,
	ctx: ExtensionContext,
): void {
	if (state.config !== undefined || state.configError !== undefined) return;
	try {
		state.config = loadConfig({
			configPath: options.configPath,
			env: options.env,
		});
	} catch (error) {
		state.configError = messageOf(error);
		if (!state.reportedConfig) {
			ctx.ui.notify(state.configError, "error");
			state.reportedConfig = true;
		}
	}
}
