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
import { resetPrewarm } from "./prewarm.ts";
import { contentText, snapshot } from "./project.ts";
import { settle } from "./settle.ts";
import { log, notifyProgress, pageCount } from "./status.ts";
import { messageOf } from "./text.ts";
import type { State, WiringOptions } from "./types.ts";

export function createWiring(
	options: WiringOptions = {},
): (pi: ExtensionAPI) => void {
	return (pi) => {
		const state: State = {};
		let reads:
			| { files: Set<string>; count: number; tokens: number }
			| undefined;

		const syncSession = (ctx: ExtensionContext): void => {
			const id = ctx.sessionManager.getSessionId();
			if (state.sessionId === id) return;
			state.sessionId = id;
			state.closed = false;
			state.attempt = undefined;
			state.projectionCache = undefined;
			state.turnLeaf = undefined;
			state.justCompacted = false;
			resetPrewarm(state);
		};

		// turn_end 返回草稿时宿主尚未写入；下一轮开始或本次运行结束才可确认。
		const confirmTurn = (ctx: ExtensionContext): void => {
			if (state.turnLeaf === undefined) return;
			showBoundary(ctx, state, state.turnLeaf);
			state.turnLeaf = undefined;
		};

		pi.on("session_start", (_event, ctx) => {
			reads = undefined;
			state.config = undefined;
			state.sessionId = ctx.sessionManager.getSessionId();
			state.closed = false;
			state.turnLeaf = undefined;
			state.justCompacted = false;
			state.projectionCache = undefined;
			resetPrewarm(state);
			ensureConfig(state, options, ctx);
		});

		pi.on("turn_end", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			syncSession(ctx);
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
			state.turnLeaf = undefined;
		});
		pi.on("turn_start", (_event, ctx) => {
			confirmTurn(ctx);
		});
		pi.on("agent_end", (_event, ctx) => {
			confirmTurn(ctx);
		});

		pi.on("agent_settled", (event, ctx) => {
			if (reads && state.config) {
				log(
					ctx,
					state.config,
					"debug",
					`archive reads: ${reads.count}, distinct files: ${reads.files.size}, returned ~${reads.tokens} tokens`,
				);
				reads = undefined;
			}
			const skippedTurn =
				state.turnLeaf !== undefined &&
				state.turnLeaf === ctx.sessionManager.getLeafId();
			state.turnLeaf = undefined;
			if (!event.aborted && !skippedTurn) return;
			const config = state.config;
			if (!config?.watermark.enabled || state.closed) return;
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
		});

		pi.on("agent_before_settle", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			syncSession(ctx);
			return settle(state, ctx, event, options);
		});

		pi.on("session_before_compact", async (event, ctx) => {
			ensureConfig(state, options, ctx);
			syncSession(ctx);
			return compact(state, ctx, event, options);
		});

		pi.on("session_compact", (event, ctx) => {
			if (
				event.reason === "manual" &&
				state.config?.compaction.reopenAutoOnManual === true
			) {
				state.closed = false;
				state.justCompacted = false;
			}
			state.projectionCache = undefined;
			state.turnLeaf = undefined;
			resetPrewarm(state);
			showArchive(ctx, event.compactionEntry, state.config);
		});

		const abort = (): void => {
			reads = undefined;
			state.turnLeaf = undefined;
			state.projectionCache = undefined;
			state.attempt = undefined;
			state.justCompacted = false;
			resetPrewarm(state);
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
	const leaf = ctx.sessionManager.getLeafEntry();
	if (!leaf || leaf.id === before) return;
	if (leaf.type === "compaction") showArchive(ctx, leaf, state.config);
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
