import { estimateTokens } from "../pages/index.ts";
import { planCompaction } from "../plan/index.ts";
import type { CompactionInput } from "../prewarm/index.ts";
import { summaryOf } from "./details.ts";
import { estimatePointerTokens } from "./offload.ts";
import { type Snapshot, uncoveredEntries } from "./project.ts";

type Mode = "settle" | "manual" | "auto";

/** 两个入口共用准入和压缩内容；只有回合边界事件能同时提交 context_edit。 */
export function preflight(
	snapshot: Snapshot,
	artifact: CompactionInput,
	mode: Mode,
) {
	const { config, entries, contextWindow, history } = snapshot;
	const { pages } = artifact.directory;
	const summary = summaryOf(snapshot.branch, artifact.directory);
	const samplePath = pages.at(-1)?.path;
	const result = planCompaction({
		config,
		entries,
		contextWindow,
		usageTokens: history,
		summaryTokens: estimateTokens(summary),
		pointerTokens:
			mode === "settle" && samplePath !== undefined
				? estimatePointerTokens(config, samplePath)
				: undefined,
		manual: mode === "manual",
		allowOffload: mode === "settle",
	});
	if (result.kind === "below") return result;
	if (result.kind === "skip") {
		return {
			kind: "skip",
			message:
				result.reason === "no-cut"
					? "no safe cut point"
					: "compacted history would still reach the watermark",
		} as const;
	}
	const { plan } = result;
	if (
		artifact.coveredTo !== undefined &&
		uncoveredEntries(snapshot, plan.cutIndex, artifact.coveredTo).length > 0
	) {
		return {
			kind: "skip",
			message: "archive does not cover all cold messages",
		} as const;
	}
	return {
		kind: "ready" as const,
		snapshot,
		artifact,
		summary,
		plan,
	};
}
