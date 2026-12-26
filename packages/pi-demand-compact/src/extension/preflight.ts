import { estimateTokens } from "../pages/index.ts";
import { planCompaction, triggerThreshold } from "../plan/index.ts";
import { type CompactionInput, carryRequests } from "../prewarm/index.ts";
import { earlierRequests, summaryOf } from "./details.ts";
import { type Snapshot, uncoveredEntries } from "./project.ts";

/** 手动压缩只绕过水位线，保留与自动压缩相同的热区和冷页覆盖检查。 */
export function preflight(
	snapshot: Snapshot,
	artifact: CompactionInput,
	manual = false,
) {
	const { config, entries, contextWindow, history, fixedTokens } = snapshot;
	const summary = summaryOf(snapshot.branch, artifact.directory);
	const summaryTokens = estimateTokens(summary);
	const result = planCompaction({
		config,
		entries,
		contextWindow,
		usageTokens: history,
		fixedTokens,
		summaryTokens,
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
	// 热区在预热后还会增长，只有提交时才知道能带多少旧请求。
	const room =
		triggerThreshold(config, contextWindow) -
		fixedTokens -
		plan.hotZoneTokens -
		summaryTokens -
		1;
	const directory = artifact.directory;
	const memory = carryRequests(
		directory,
		earlierRequests(snapshot.branch),
		config.index.recentUserTokens,
		config.index.recentUserTotalTokens,
		room,
	);
	if (!memory)
		return { kind: "ready" as const, snapshot, artifact, summary, plan };
	const next = { ...directory, ...memory };
	return {
		kind: "ready" as const,
		snapshot,
		artifact: { ...artifact, directory: next },
		summary: summaryOf(snapshot.branch, next),
		plan,
	};
}
