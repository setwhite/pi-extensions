import type { Config } from "../config/index.ts";
import {
	cleanExpiredPages,
	writeIndexFile,
	writePage,
} from "../pages/index.ts";
import type { PreparedCompaction } from "./types.ts";

export async function commitPrewarm(
	artifact: PreparedCompaction,
	config: Config,
	now: number = Date.now(),
): Promise<void> {
	const pending = artifact.commit;
	if (pending === undefined) return;
	for (const planned of pending.pages) {
		await writePage(planned.page, planned.target);
	}
	if (pending.index !== undefined) {
		await writeIndexFile(
			pending.target,
			pending.index.number,
			pending.index.content,
		);
	}
	await cleanExpiredPages(pending.target, config.pages.retentionDays, now);
}
