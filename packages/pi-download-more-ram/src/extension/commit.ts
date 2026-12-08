import {
	buildDraft,
	type CompactionDraft,
	hotZoneStartIndex,
	partitionSealedChunks,
	planCompaction,
} from "../compaction/index.ts";
import type { SummaryRecord } from "../summary/index.ts";
import { archiveBranch } from "./archive.ts";
import { type BranchMessage, historyOf } from "./branch.ts";
import type { ModelReply } from "./model.ts";
import {
	type NonDraftOutcome,
	noticeOf,
	remindUnconfigured,
} from "./reason.ts";
import {
	buildCandidateChunks,
	computeMissingChunks,
	resolveCachedChunks,
} from "./resolve-chunks.ts";
import { resolveReduce } from "./resolve-reduce.ts";
import type { SessionScope } from "./scope.ts";
import { awaitPlanning, notesFor } from "./summary-input.ts";

export interface CommitInput {
	scope: SessionScope;
	messages: readonly BranchMessage[];
	/** 剥离模板外壳后的上代摘要，用于二次及后续压缩的 Reduce 延续。 */
	previousSummary?: string;
	contextWindow: number;
	usageTokens: number | null;
	/** 手动 /compact 的重点文本，仅送入单次 Reduce 提示词。 */
	focus?: string;
	/** 手动压缩不受水位线约束，并允许在熔断下探测一次。 */
	manual?: boolean;
	/** 是否允许生成热区 context_edit 卸载项；默认 true。 */
	allowContextEdits?: boolean;
	/** 本次调用的取消信号；不填用会话级的那一个。 */
	signal?: AbortSignal;
}

export type CommitOutcome =
	| NonDraftOutcome
	| { kind: "draft"; draft: CompactionDraft; reply?: ModelReply };

/**
 * 一次压缩切换：先算封存块对齐切点，再复用预热块与预热 Reduce，
 * 仅并发补算缺失块并合流，最后落盘冷页与拼装边界 draft。
 */
export async function commit(input: CommitInput): Promise<CommitOutcome> {
	const { scope, messages, previousSummary, focus } = input;
	const { config } = scope;
	const manual = input.manual === true;
	const entries = historyOf(messages);
	const sealed = partitionSealedChunks(
		entries,
		hotZoneStartIndex(entries, config.hotZone),
		config,
	);
	const sealedEndIndex = sealed.at(-1)?.endIndex;
	const plan = planCompaction({
		config,
		entries,
		contextWindow: input.contextWindow,
		usageTokens: input.usageTokens,
		...(manual ? { manual: true } : {}),
		...(input.allowContextEdits === undefined
			? {}
			: { allowContextEdits: input.allowContextEdits }),
		...(sealedEndIndex === undefined ? {} : { sealedEndIndex }),
	});
	if (plan === undefined) {
		return {
			kind: "skipped",
			reason: manual ? "nothing_to_archive" : "below_watermark",
		};
	}

	const admitted = scope.summarizer.admit("phase", manual);
	if (admitted === "unconfigured") return remindUnconfigured(scope, manual);

	const signal = input.signal ?? scope.signal;
	const aborted: CommitOutcome = { kind: "skipped", reason: "aborted" };
	await awaitPlanning(scope.planning, signal);
	if (signal.aborted) return aborted;
	const cutIndex = plan.candidates.length;
	const chunks = await buildCandidateChunks(scope, messages, cutIndex, sealed);
	const { records, missing } = await resolveCachedChunks(scope, chunks, signal);
	if (signal.aborted) return aborted;
	if (missing.length > 0 && admitted !== "allow") {
		return { kind: "skipped", reason: admitted };
	}

	const usage = scope.captureUsage();
	const computed = await computeMissingChunks({
		scope,
		chunks,
		missing,
		records,
		manual,
		complete: usage.complete,
		signal,
	});
	if (computed.outcome === "aborted") return aborted;
	if (computed.outcome === "failed") return noticeOf(computed.result);

	const reduced = await resolveReduce({
		scope,
		chunkKeys: chunks.map((chunk) => chunk.key),
		records: records as SummaryRecord[],
		previousSummary,
		focus,
		manual,
		complete: usage.complete,
		signal,
	});
	if (reduced.outcome === "aborted") return aborted;
	if (reduced.outcome === "skipped") {
		return { kind: "skipped", reason: reduced.reason };
	}
	if (reduced.outcome === "error") return noticeOf(reduced.result);

	const byId = new Map(messages.map((message) => [message.id, message]));
	const notes = await notesFor(scope, plan.edits, byId, signal);
	const git = config.guidance.includeGitStatus
		? await scope.gitStatus()
		: undefined;
	if (signal.aborted) return aborted;
	const editIds = new Set(plan.edits.map((edit) => edit.entryId));
	const archive = await archiveBranch(
		scope.agentDir,
		scope.sessionId,
		messages.slice(0, cutIndex),
		messages.filter((message) => editIds.has(message.id)),
	);
	const edits = plan.edits.filter((edit) => archive.byEntry.has(edit.entryId));
	const draft = buildDraft({
		config,
		plan: { ...plan, edits },
		summary: reduced.text,
		pages: archive,
		notes,
		gitStatus: git,
	});
	return { kind: "draft", draft, reply: usage.reply() };
}
