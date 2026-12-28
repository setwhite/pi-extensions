import type {
	ExtensionContext,
	SessionBeforeCompactEvent,
	SessionBeforeCompactResult,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import {
	archiveFilePath,
	buildArchive,
	renderReadback,
	writeArchive,
} from "../archive/index.ts";
import { agentDir, type Config, dataDir } from "../config/index.ts";
import {
	type ArchiveDetails,
	KIND,
	VERSION,
	type WiringOptions,
} from "./types.ts";

export function watermarkLimit(
	config: Config,
	contextWindow: number,
	modelKey?: string,
): number {
	const override =
		modelKey === undefined ? undefined : config.watermark.models[modelKey];
	const threshold = override?.threshold ?? config.watermark.threshold;
	const reserveTokens =
		override?.reserveTokens ?? config.watermark.reserveTokens;
	const raw =
		typeof threshold === "number"
			? threshold
			: Math.floor((contextWindow * Number(threshold.slice(0, -1))) / 100);
	return Math.max(0, Math.min(raw, contextWindow - reserveTokens));
}

export function archiveBaseDir(config: Config, options: WiringOptions): string {
	return config.archive.dir === ""
		? dataDir(agentDir(options.env))
		: config.archive.dir;
}

async function buildArtifact(
	config: Config,
	options: WiringOptions,
	sessionId: string,
	scope: string,
	branch: readonly SessionEntry[],
	cutId: string,
) {
	const built = buildArchive(branch, cutId, {
		stripThinking: config.archive.stripThinking,
		userTokens: config.retain.userTokens,
		userTotalTokens: config.retain.userTotalTokens,
	});
	const archivePath = await writeArchive(
		archiveFilePath(archiveBaseDir(config, options), sessionId, scope),
		built.text,
	);
	return {
		archivePath,
		readback: renderReadback(
			archivePath,
			built.retainedUsers,
			built.entries.length,
		),
		entries: built.entries.length,
		retainedUsers: built.retainedUsers.length,
	};
}

export async function beforeCompact(
	config: Config | null,
	event: SessionBeforeCompactEvent,
	ctx: ExtensionContext,
	options: WiringOptions,
): Promise<SessionBeforeCompactResult | undefined> {
	if (!config) return { cancel: true };
	const takeover =
		event.reason === "manual"
			? config.compaction.takeoverCompact
			: config.compaction.takeoverAuto;
	if (!takeover) return undefined;
	if (event.signal.aborted) return { cancel: true };

	const cutId = event.preparation.firstKeptEntryId;
	if (
		typeof cutId !== "string" ||
		!event.branchEntries.some((entry) => entry.id === cutId)
	) {
		if (config.ui.notices)
			ctx.ui.notify("pi-demand-compact: compaction cut not found", "error");
		return { cancel: true };
	}

	try {
		const leafId = ctx.sessionManager.getLeafId() ?? cutId;
		const artifact = await buildArtifact(
			config,
			options,
			ctx.sessionManager.getSessionId(),
			leafId,
			event.branchEntries,
			cutId,
		);
		if (event.signal.aborted) return { cancel: true };
		const details: ArchiveDetails = {
			kind: KIND,
			version: VERSION,
			archivePath: artifact.archivePath,
			entries: artifact.entries,
			retainedUsers: artifact.retainedUsers,
		};
		return {
			compaction: {
				// Pi's compaction result field name is fixed by the host API.
				summary: artifact.readback,
				firstKeptEntryId: cutId,
				tokensBefore: event.preparation.tokensBefore,
				details,
			},
		};
	} catch (error) {
		if (config.ui.notices)
			ctx.ui.notify(
				`pi-demand-compact: ${error instanceof Error ? error.message : String(error)}`,
				"error",
			);
		return { cancel: true };
	}
}
