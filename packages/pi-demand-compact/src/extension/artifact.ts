import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { cleanExpiredPages, type PageWriteTarget } from "../pages/index.ts";
import { commitPrewarm } from "../prewarm/index.ts";
import { detailsOf, referencedPaths } from "./details.ts";
import type { preflight } from "./preflight.ts";
import { discardPrewarm } from "./prewarm.ts";
import { log, notifyWriteFailure } from "./status.ts";
import { messageOf } from "./text.ts";
import type { State } from "./types.ts";

type Ready = Extract<ReturnType<typeof preflight>, { kind: "ready" }>;

export async function commitArtifact(
	state: State,
	ctx: ExtensionContext,
	ready: Ready,
	signal?: AbortSignal,
) {
	const { artifact, plan, snapshot } = ready;
	const { directory, commit, usage } = artifact;
	if (signal?.aborted) return undefined;
	try {
		if (commit) await commitPrewarm(commit, signal);
		if (signal?.aborted) {
			discardPrewarm(state);
			return undefined;
		}
		const details = detailsOf(directory);
		if (commit && snapshot.config.pages.retentionDays > 0) {
			await cleanupExpired(ctx, snapshot.config, commit.target, details);
		}
		if (signal?.aborted) {
			discardPrewarm(state);
			return undefined;
		}
		return {
			summary: ready.summary,
			firstKeptEntryId: plan.firstKeptEntryId,
			details,
			usage,
		};
	} catch (error) {
		// 可能已写入部分页；不可用同一份产物重试排他写。
		discardPrewarm(state);
		if (!signal?.aborted) notifyWriteFailure(ctx, error);
		return undefined;
	}
}

async function cleanupExpired(
	ctx: ExtensionContext,
	config: Config,
	target: Pick<PageWriteTarget, "dir" | "sessionId">,
	details: ReturnType<typeof detailsOf>,
) {
	try {
		const entries = ctx.sessionManager.getEntries();
		await cleanExpiredPages(target, config.pages.retentionDays, {
			entryIds: entries.map((entry) => entry.id),
			references: referencedPaths(entries, details),
		});
	} catch (error) {
		log(ctx, config, "warn", `page cleanup failed: ${messageOf(error)}`);
	}
}
