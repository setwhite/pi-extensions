import {
	writeIndexFile,
	writePage,
	writePreparedPage,
	writePreparedToolFile,
} from "../pages/index.ts";
import type { PrewarmCommit } from "./types.ts";

export async function commitPrewarm(pending: PrewarmCommit): Promise<void> {
	for (const tool of pending.tools ?? []) {
		await writePreparedToolFile(tool);
	}
	for (const planned of pending.pages) {
		if ("file" in planned) await writePreparedPage(planned.file);
		else await writePage(planned.page, planned.target);
	}
	for (const index of pending.indexes ?? []) {
		await writeIndexFile(index.target, index.number, index.content);
	}
}
