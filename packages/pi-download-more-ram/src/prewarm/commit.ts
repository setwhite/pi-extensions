import { writeIndexFile, writePage } from "../pages/index.ts";
import type { PreparedCompaction } from "./types.ts";

export async function commitPrewarm(
	artifact: PreparedCompaction,
): Promise<void> {
	const pending = artifact.commit;
	if (pending === undefined) return;
	for (const planned of pending.pages) {
		await writePage(planned.page, planned.target);
	}
	const { index } = pending;
	if (index !== undefined) {
		await writeIndexFile(index.target, index.number, index.content);
	}
}
