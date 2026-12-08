import { type CacheTarget, writeSummaryCache } from "../cold-page/index.ts";
import {
	type Complete,
	canShortcutReduce,
	renderSummary,
	type SummaryRecord,
	type SummaryResult,
	unconfiguredReminder,
} from "../summary/index.ts";
import { reduceCacheKey, reduceCacheTarget } from "./cache-key.ts";
import type { SessionScope } from "./scope.ts";

export type ReduceResolveOutcome =
	| { outcome: "ok"; text: string }
	| { outcome: "aborted" }
	| { outcome: "skipped"; reason: "cooling_down" | "circuit_open" }
	| { outcome: "error"; result: SummaryResult };

function withNotice(record: SummaryRecord, notice: string): SummaryRecord {
	return record.notice.trim() === "" ? { ...record, notice } : record;
}

/** Reduce 合流：直出 -> 命中无 focus 预热/磁盘缓存 -> 单次 Reduce 调用并回写无 focus 缓存。 */
export async function resolveReduce(input: {
	scope: SessionScope;
	chunkKeys: readonly string[];
	records: readonly SummaryRecord[];
	previousSummary: string | undefined;
	focus: string | undefined;
	manual: boolean;
	complete: Complete;
	signal: AbortSignal;
}): Promise<ReduceResolveOutcome> {
	const { scope, chunkKeys, records, previousSummary, focus, manual } = input;
	const { complete, signal } = input;
	const notice = scope.config.guidance.archiveNotice;
	const hasPrev = (previousSummary?.trim() ?? "") !== "";
	const hasFocus = (focus?.trim() ?? "") !== "";

	const direct = canShortcutReduce(records, previousSummary, focus);
	if (direct !== undefined) {
		return { outcome: "ok", text: renderSummary(withNotice(direct, notice)) };
	}

	let cacheTarget: CacheTarget | undefined;
	if (!hasFocus) {
		const key = await reduceCacheKey(previousSummary, chunkKeys);
		cacheTarget = reduceCacheTarget(
			scope.agentDir,
			scope.sessionId,
			previousSummary,
			chunkKeys,
		);
		const cached = await scope.warm.waitFor(key, signal, cacheTarget);
		if (signal.aborted) return { outcome: "aborted" };
		if (cached !== undefined) {
			return { outcome: "ok", text: renderSummary(withNotice(cached, notice)) };
		}
	}

	const { phaseMode } = scope.config.summarizer;
	if (phaseMode === "llm") {
		const gate = scope.summarizer.admit("phase", manual);
		if (gate === "unconfigured") {
			return {
				outcome: "error",
				result: {
					outcome: "unconfigured",
					reminder: unconfiguredReminder("phase"),
					health: scope.summarizer.health(),
				},
			};
		}
		if (gate !== "allow") return { outcome: "skipped", reason: gate };
	}

	const reduced = await scope.summarizer.reduce({
		records,
		complete,
		signal,
		...(hasPrev ? { previousSummary } : {}),
		...(hasFocus ? { focus } : {}),
		...(manual ? { manual: true } : {}),
	});
	if (reduced.outcome !== "ok") {
		return signal.aborted || reduced.outcome === "aborted"
			? { outcome: "aborted" }
			: { outcome: "error", result: reduced };
	}

	const cacheable =
		cacheTarget !== undefined &&
		!signal.aborted &&
		(phaseMode === "programmatic" || reduced.source === "llm");
	if (cacheable && cacheTarget !== undefined) {
		await writeSummaryCache(cacheTarget, reduced.record);
	}
	return { outcome: "ok", text: reduced.text };
}
