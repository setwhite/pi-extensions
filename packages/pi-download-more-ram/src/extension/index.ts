import type {
	ExtensionAPI,
	ExtensionContext,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { type Config, loadConfig } from "../config/index.ts";
import { compact } from "./compact.ts";
import { ownDetails } from "./details.ts";
import { discardPrewarm, triggerPrewarm } from "./prewarm.ts";
import { settle } from "./settle.ts";
import { notifyProgress, pageCount } from "./status.ts";
import { messageOf } from "./text.ts";
import type { State, WiringOptions } from "./types.ts";

export type { PreparedCompaction } from "./types.ts";

export function createWiring(
	options: WiringOptions = {},
): (pi: ExtensionAPI) => void {
	return (pi) => {
		const state: State = { skips: 0 };
		let settlement:
			| { leafId: string | null; signal: AbortSignal; unsubscribe: () => void }
			| undefined;
		const resetSettlement = (): void => {
			settlement?.unsubscribe();
			settlement = undefined;
		};

		pi.on("session_start", (_event, ctx) => {
			resetSettlement();
			state.config = undefined;
			state.projectionCache = undefined;
			state.settleNotice = undefined;
			ensureConfig(state, options, ctx);
			discardPrewarm(state);
			state.skips = 0;
		});

		pi.on("turn_end", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			await triggerPrewarm(state, ctx, event, options);
		});

		pi.on("agent_start", resetSettlement);
		pi.on("agent_end", (_event, ctx) => {
			resetSettlement();
			if (ctx.mode !== "tui" || state.config?.watermark.enabled !== true)
				return;

			// 提前监听，避免在其他收尾处理器尚未返回时漏掉 Esc。
			const controller = new AbortController();
			const unsubscribe = ctx.ui.onTerminalInput((data) => {
				if (isEscape(data)) controller.abort();
				return undefined;
			});
			settlement = {
				leafId: ctx.sessionManager.getLeafId(),
				signal: controller.signal,
				unsubscribe,
			};
		});
		pi.on("agent_settled", (event, ctx) => {
			const before = settlement?.leafId;
			const notice = state.settleNotice;
			state.settleNotice = undefined;
			resetSettlement();
			// 边界草稿没有 session_compact 回执，不能把原来的叶子误报成本轮成果。
			if (event.aborted || before === undefined) return;
			const leaf = ctx.sessionManager.getLeafEntry();
			if (leaf?.id === before) return;
			if (leaf?.type === "compaction") showArchive(ctx, leaf, state.config);
			else if (notice) notifyProgress(ctx, notice, state.config);
		});

		pi.on("agent_before_settle", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			return settle(state, ctx, event, options, settlement?.signal);
		});

		pi.on("session_before_compact", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			return compact(state, ctx, event, options);
		});

		pi.on("session_compact", (event, ctx) => {
			state.projectionCache = undefined;
			state.settleNotice = undefined;
			discardPrewarm(state);
			state.skips = 0;
			showArchive(ctx, event.compactionEntry, state.config);
		});

		const abort = (): void => {
			state.projectionCache = undefined;
			state.settleNotice = undefined;
			resetSettlement();
			discardPrewarm(state);
		};
		pi.on("session_before_switch", abort);
		pi.on("session_before_fork", abort);
		pi.on("session_before_tree", abort);
		pi.on("session_shutdown", abort);
	};
}

export default createWiring();

function showArchive(
	ctx: ExtensionContext,
	entry: SessionEntry | undefined,
	config?: Config | null,
): void {
	if (entry?.type !== "compaction") return;
	const details = ownDetails(entry.details);
	if (Array.isArray(details?.pages)) {
		notifyProgress(
			ctx,
			`Compacted · ${pageCount(details.pages.length)} total`,
			config,
		);
	}
}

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
	if (state.config !== undefined) return;
	try {
		state.config = loadConfig({
			configPath: options.configPath,
			env: options.env,
		});
	} catch (error) {
		state.config = null;
		ctx.ui.notify(messageOf(error), "error");
	}
}
