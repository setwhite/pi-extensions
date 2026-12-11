import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Config } from "../config/index.ts";
import { cleanExpiredPages } from "../pages/index.ts";
import { commitPrewarm, type PreparedCompaction } from "../prewarm/index.ts";
import { log, notifyWriteFailure } from "./status.ts";
import { messageOf } from "./text.ts";
import type { State } from "./types.ts";
import { KIND } from "./types.ts";

export function usable(
	artifact: PreparedCompaction | undefined,
): artifact is PreparedCompaction {
	return (
		artifact !== undefined &&
		artifact.pages.length > 0 &&
		artifact.groups.length > 0
	);
}

export async function commitArtifact(
	state: State,
	ctx: ExtensionContext,
	config: Config,
	artifact: PreparedCompaction,
): Promise<boolean> {
	try {
		await commitPrewarm(artifact);
	} catch (error) {
		state.controller?.abortAll();
		notifyWriteFailure(ctx, error);
		return false;
	}
	if (artifact.commit !== undefined) {
		try {
			await cleanExpiredPages(
				artifact.commit.target,
				config.pages.retentionDays,
			);
		} catch (error) {
			log(ctx, config, "warn", `page cleanup failed: ${messageOf(error)}`);
		}
	}
	return true;
}

export function recordUsage(
	pi: ExtensionAPI,
	state: State,
	artifact: PreparedCompaction,
): void {
	const usage = artifact.usage;
	if (usage === undefined || state.recorded.has(artifact)) return;
	pi.appendUsage({
		kind: KIND,
		provider: usage.provider,
		model: usage.model,
		usage: usage.usage,
		note: usage.note ?? "prewarm",
	});
	state.recorded.add(artifact);
}
