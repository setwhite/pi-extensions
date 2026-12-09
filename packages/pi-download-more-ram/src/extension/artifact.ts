import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { PreparedCompaction } from "../prewarm/index.ts";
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
