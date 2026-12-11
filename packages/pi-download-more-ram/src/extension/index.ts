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
			recorded: new WeakSet(),
			skips: 0,
		};

		pi.on("session_start", (_event, ctx) => {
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

		pi.on("agent_before_settle", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			return settle(state, ctx, event, options, pi);
		});

		pi.on("session_before_compact", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			return compact(state, ctx, event, options, pi);
		});

		pi.on("session_compact", (_event, ctx) => {
			state.controller?.abortAll();
			state.skips = 0;
			clearStatus(ctx);
		});

		const abort = (ctx: ExtensionContext): void => {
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
