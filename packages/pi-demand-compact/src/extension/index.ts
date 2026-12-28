import type {
	ExtensionAPI,
	ExtensionContext,
	SessionBeforeCompactEvent,
} from "@earendil-works/pi-coding-agent";
import { cleanupArchives, sessionArchiveDir } from "../archive/index.ts";
import { type Config, loadConfig } from "../config/index.ts";
import { archiveBaseDir, beforeCompact, watermarkLimit } from "./compact.ts";
import type { WiringOptions } from "./types.ts";

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function modelKey(model: unknown): string | undefined {
	if (typeof model !== "object" || model === null) return undefined;
	const record = model as { provider?: unknown; id?: unknown };
	if (typeof record.provider !== "string" || typeof record.id !== "string")
		return undefined;
	return `${record.provider}/${record.id}`;
}

export function createWiring(
	options: WiringOptions = {},
): (pi: ExtensionAPI) => void {
	return (pi) => {
		let config: Config | null | undefined;
		let compacting = false;

		const currentConfig = (ctx: ExtensionContext): Config | null => {
			if (config === undefined) {
				try {
					config = loadConfig({
						configPath: options.configPath,
						env: options.env,
					});
				} catch (error) {
					config = null;
					ctx.ui.notify(errorText(error), "error");
				}
			}
			return config ?? null;
		};

		pi.on("session_start", async (_event, ctx) => {
			config = undefined;
			compacting = false;
			const loaded = currentConfig(ctx);
			if (!loaded || loaded.archive.retentionDays <= 0) return;
			const base = archiveBaseDir(loaded, options);
			const keep = sessionArchiveDir(base, ctx.sessionManager.getSessionId());
			try {
				await cleanupArchives(base, loaded.archive.retentionDays, { keep });
			} catch (error) {
				if (loaded.ui.notices)
					ctx.ui.notify(
						`pi-demand-compact: cleanup failed: ${errorText(error)}`,
						"warning",
					);
			}
		});

		pi.on(
			"session_before_compact",
			async (event: SessionBeforeCompactEvent, ctx) => {
				const loaded = currentConfig(ctx);
				return beforeCompact(loaded, event, ctx, options);
			},
		);

		pi.on("agent_settled", async (event, ctx) => {
			const loaded = currentConfig(ctx);
			if (!loaded?.watermark.enabled || event.aborted) return;
			if (compacting) return;
			if (!loaded.compaction.takeoverAuto || !loaded.compaction.takeoverCompact)
				return;
			const usage = ctx.getContextUsage();
			if (!usage || usage.tokens === null) return;
			if (
				usage.tokens <
				watermarkLimit(loaded, usage.contextWindow, modelKey(ctx.model))
			)
				return;
			compacting = true;
			try {
				await new Promise<void>((resolve) => {
					ctx.compact({
						onComplete: () => resolve(),
						onError: () => resolve(),
					});
				});
			} catch (error) {
				if (loaded.ui.notices)
					ctx.ui.notify(`pi-demand-compact: ${errorText(error)}`, "error");
			} finally {
				// A failed attempt should not disable future runs in this session.
				compacting = false;
			}
		});
	};
}

export default createWiring();
