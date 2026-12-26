import {
	writeIndexFile,
	writePage,
	writePreparedPage,
	writePreparedToolFile,
} from "../pages/index.ts";
import type { PrewarmCommit } from "./types.ts";

function checkAborted(signal: AbortSignal | undefined): void {
	if (signal?.aborted) throw new DOMException("aborted", "AbortError");
}

export async function commitPrewarm(
	pending: PrewarmCommit,
	signal?: AbortSignal,
): Promise<void> {
	for (const tool of pending.tools ?? []) {
		checkAborted(signal);
		await writePreparedToolFile(tool);
	}
	for (const planned of pending.pages) {
		checkAborted(signal);
		if ("file" in planned) await writePreparedPage(planned.file);
		else await writePage(planned.page, planned.target);
	}
	for (const index of pending.indexes ?? []) {
		checkAborted(signal);
		await writeIndexFile(index.target, index.number, index.content);
	}
}
