import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { cleanExpiredPages } from "../pages/index.ts";
import { commitPrewarm, type PrewarmCommit } from "../prewarm/index.ts";
import { detailsOf, referencedPaths } from "./details.ts";
import { writeOffloadPages } from "./offload.ts";
import type { preflight } from "./preflight.ts";
import { discardPrewarm } from "./prewarm.ts";
import { log, notifyWriteFailure } from "./status.ts";
import { messageOf } from "./text.ts";
import type { State, WiringOptions } from "./types.ts";

type Ready = Extract<ReturnType<typeof preflight>, { kind: "ready" }>;

export async function commitArtifact(
	state: State,
	ctx: ExtensionContext,
	options: WiringOptions,
	ready: Ready,
) {
	const { artifact, plan, snapshot } = ready;
	const { directory, commit, usage } = artifact;
	try {
		if (commit) await commitPrewarm(commit);
		const { edits, pages } = await writeOffloadPages(
			ctx,
			options,
			snapshot,
			directory.pages,
			plan,
		);
		const details = detailsOf(directory, pages);
		if (commit && snapshot.config.pages.retentionDays > 0) {
			await cleanup(ctx, snapshot.config, commit, details);
		}
		state.skips = 0;
		return {
			edits,
			compaction: {
				summary: directory.summary,
				firstKeptEntryId: plan.firstKeptEntryId,
				details,
				usage,
			},
		};
	} catch (error) {
		// 可能已写入部分页；不可用同一份产物重试排他写。
		discardPrewarm(state, ctx);
		notifyWriteFailure(ctx, error);
		return undefined;
	}
}

async function cleanup(
	ctx: ExtensionContext,
	config: Config,
	commit: PrewarmCommit,
	details: ReturnType<typeof detailsOf>,
) {
	try {
		const entries = ctx.sessionManager.getEntries();
		await cleanExpiredPages(commit.target, config.pages.retentionDays, {
			entryIds: entries.map((entry) => entry.id),
			references: referencedPaths(entries, details),
		});
	} catch (error) {
		log(ctx, config, "warn", `page cleanup failed: ${messageOf(error)}`);
	}
}
