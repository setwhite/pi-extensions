import { estimateTokens } from "../pages/index.ts";
import { planCompaction } from "../plan/index.ts";
import type { CompactionInput } from "../prewarm/index.ts";
import { summaryOf } from "./details.ts";
import { type Snapshot, uncoveredEntries } from "./project.ts";

/** 手动压缩只绕过水位线，保留与自动压缩相同的热区和冷页覆盖检查。 */
export function preflight(
	snapshot: Snapshot,
	artifact: CompactionInput,
	manual = false,
) {
	const { config, entries, contextWindow, history, fixedTokens } = snapshot;
	const summary = summaryOf(snapshot.branch, artifact.directory);
	const result = planCompaction({
		config,
		entries,
		contextWindow,
		usageTokens: history,
		fixedTokens,
		summaryTokens: estimateTokens(summary),
		manual,
		cutIndex: artifact.cutIndex,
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
