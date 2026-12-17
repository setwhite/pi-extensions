import type {
	ExtensionAPI,
	ExtensionContext,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { type Config, loadConfig } from "../config/index.ts";
import { archiveReadKey, estimateTokens } from "../pages/index.ts";
import { reachedWatermark } from "../plan/index.ts";
import { compact } from "./compact.ts";
import { ownDetails } from "./details.ts";
import { pagesDir } from "./paths.ts";
import { discardPrewarm, reportPrewarm } from "./prewarm.ts";
import { contentText, snapshot } from "./project.ts";
import { settle } from "./settle.ts";
import { log, notifyProgress, pageCount } from "./status.ts";
import { messageOf } from "./text.ts";
import type { State, WiringOptions } from "./types.ts";

export type { PreparedCompaction } from "./types.ts";

export function createWiring(
	options: WiringOptions = {},
): (pi: ExtensionAPI) => void {
	return (pi) => {
		const state: State = { skips: 0 };
		let reads:
			| { files: Set<string>; count: number; tokens: number }
			| undefined;
		let settlement:
			| { leafId: string | null; signal: AbortSignal; unsubscribe: () => void }
			| undefined;
		const resetSettlement = (): void => {
			settlement?.unsubscribe();
			settlement = undefined;
		};

		// turn_end 返回草稿时宿主尚未写入；下一轮开始或本次运行结束才可确认。
		const confirmTurn = (ctx: ExtensionContext): void => {
			if (state.turnLeaf === undefined) return;
			showBoundary(ctx, state, state.turnLeaf);
		};

		pi.on("session_start", (_event, ctx) => {
			reads = undefined;
			resetSettlement();
			state.config = undefined;
			state.turnLeaf = undefined;
			state.projectionCache = undefined;
			state.settleNotice = undefined;
			ensureConfig(state, options, ctx);
			discardPrewarm(state);
			state.skips = 0;
		});

		pi.on("turn_end", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			return settle(state, ctx, event, options);
		});

		pi.on("tool_result", (event, ctx) => {
			const config = state.config;
			if (
				!config?.watermark.enabled ||
				config.log.level !== "debug" ||
				event.toolName !== "read" ||
				event.isError
			)
				return;
			const path = event.input.path;
			if (typeof path !== "string") return;
			const key = archiveReadKey(path, ctx.cwd, {
				dir: pagesDir(config, options),
				sessionId: ctx.sessionManager.getSessionId(),
			});
			if (!key) return;
			reads ??= { files: new Set(), count: 0, tokens: 0 };
			reads.files.add(key);
			reads.count++;
			reads.tokens += estimateTokens(contentText(event.content));
		});

		pi.on("agent_start", () => {
			reads = undefined;
			resetSettlement();
			state.turnLeaf = undefined;
		});
		pi.on("turn_start", (_event, ctx) => {
			confirmTurn(ctx);
			state.turnLeaf = undefined;
		});
		pi.on("agent_end", (_event, ctx) => {
			confirmTurn(ctx);
			resetSettlement();
			if (
				state.turnLeaf !== undefined ||
				ctx.mode !== "tui" ||
				state.config?.watermark.enabled !== true
			)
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
			reportPrewarm(state, ctx);
			if (reads && state.config) {
				log(
					ctx,
					state.config,
					"debug",
					`archive reads: ${reads.count}, distinct files: ${reads.files.size}, returned ~${reads.tokens} tokens`,
				);
				reads = undefined;
			}
			const before = settlement?.leafId;
			resetSettlement();
			const skippedTurn =
				state.turnLeaf !== undefined &&
				state.turnLeaf === ctx.sessionManager.getLeafId();
			state.turnLeaf = undefined;
			if (event.aborted || skippedTurn) {
				state.settleNotice = undefined;
				const config = state.config;
				if (
					ctx.mode !== "tui" ||
					!config?.watermark.enabled ||
					!config.ui.notices
				)
					return;
				const current = snapshot(ctx, config, state);
				if (
					current &&
					reachedWatermark(config, current.contextWindow, current.history)
				)
					notifyProgress(
						ctx,
						"Context at watermark. Run /compact to free space.",
						config,
					);
				return;
			}
			if (before !== undefined) showBoundary(ctx, state, before);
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
			state.turnLeaf = undefined;
			state.settleNotice = undefined;
			discardPrewarm(state);
			state.skips = 0;
			showArchive(ctx, event.compactionEntry, state.config);
		});

		const abort = (): void => {
			reads = undefined;
			state.turnLeaf = undefined;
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

function showBoundary(
	ctx: ExtensionContext,
	state: State,
	before: string | null,
): void {
	const notice = state.settleNotice;
	state.settleNotice = undefined;
	const leaf = ctx.sessionManager.getLeafEntry();
	if (!leaf || leaf.id === before) return;
	if (leaf.type === "compaction") showArchive(ctx, leaf, state.config);
	else if (leaf.type === "context_edit" && notice)
		notifyProgress(ctx, notice, state.config);
}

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
