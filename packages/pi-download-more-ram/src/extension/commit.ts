import {
	buildDraft,
	type CompactionDraft,
	planCompaction,
} from "../compaction/index.ts";
import { type SummaryResult, unconfiguredReminder } from "../summary/index.ts";
import { archiveBranch } from "./archive.ts";
import { type BranchMessage, historyOf, transcriptOf } from "./branch.ts";
import type { ModelReply } from "./model.ts";
import type { SessionScope } from "./scope.ts";
import { notesFor, previousRecords, withFocus } from "./summary-input.ts";

export interface CommitInput {
	scope: SessionScope;
	messages: readonly BranchMessage[];
	contextWindow: number;
	usageTokens: number | null;
	/** 手动 /compact 的重点文本，进摘要提示词。 */
	focus?: string;
	/** 手动压缩不受水位线约束，并允许在熔断下探测一次。 */
	manual?: boolean;
	/** 本次调用的取消信号；不填用会话级的那一个。 */
	signal?: AbortSignal;
}

export type CommitOutcome =
	| {
			kind: "skipped";
			reason:
				| "below_watermark"
				| "nothing_to_archive"
				| "unconfigured"
				| "cooling_down"
				| "circuit_open"
				| "aborted";
	  }
	| { kind: "notice"; message: string }
	| { kind: "draft"; draft: CompactionDraft; reply?: ModelReply };

const CIRCUIT_NOTE = "Circuit opened; run /compact to try once, or restart pi.";
const COOLDOWN_NOTE =
	"Cooling down; the next automatic compaction retries after the cooldown.";

/**
 * 提示策略：只在刚发生失败时提示一次，把熔断转变并进同一条。
 * 纯跳过（冷却期、已开的熔断、外部取消）不携带新信息，一律静默。
 */
function noticeOf(result: SummaryResult): CommitOutcome {
	if (result.outcome === "unconfigured") {
		return { kind: "notice", message: result.reminder };
	}
	if (result.outcome === "failed") {
		const note =
			result.health.health === "circuit_open" ? CIRCUIT_NOTE : COOLDOWN_NOTE;
		return {
			kind: "notice",
			message: `pi-download-more-ram: summary failed (${result.tried.join(", ")}): ${result.error}. ${note}`,
		};
	}
	// 外部取消（切分支、shutdown）不是失败：静默收手，不提示、不计数。
	if (result.outcome === "aborted")
		return { kind: "skipped", reason: "aborted" };
	if (result.outcome === "cooling_down") {
		return { kind: "skipped", reason: "cooling_down" };
	}
	if (result.outcome === "circuit_open") {
		return { kind: "skipped", reason: "circuit_open" };
	}
	return { kind: "skipped", reason: "nothing_to_archive" };
}

/** 未配模型：不落盘，自动路径每个会话只提醒一次，手动 /compact 每次都答复。 */
function remind(scope: SessionScope, manual: boolean): CommitOutcome {
	if (!manual && scope.reminded)
		return { kind: "skipped", reason: "unconfigured" };
	scope.reminded = true;
	return { kind: "notice", message: unconfiguredReminder("phase") };
}

/**
 * 一次压缩切换：先算切点，再把切点前条目与热区待替换的工具输出写进冷页，
 * 复用已 ready 的预热摘要，补齐剩下的，最后拼边界 draft。
 */
export async function commit(input: CommitInput): Promise<CommitOutcome> {
	const { scope } = input;
	const { config } = scope;
	const manual = input.manual === true;
	const plan = planCompaction({
		config,
		entries: historyOf(input.messages),
		contextWindow: input.contextWindow,
		usageTokens: input.usageTokens,
		...(manual ? { manual: true } : {}),
	});
	if (plan === undefined) {
		return {
			kind: "skipped",
			reason: manual ? "nothing_to_archive" : "below_watermark",
		};
	}

	// 准入判定前移：未配模型、冷却期与熔断期都一个字节不落盘。
	const allowed = scope.summarizer.admit("phase", manual);
	if (allowed === "unconfigured") return remind(scope, manual);
	if (allowed !== "allow") return { kind: "skipped", reason: allowed };

	const byId = new Map(input.messages.map((message) => [message.id, message]));
	const candidateIds = new Set(plan.candidates.map((entry) => entry.id));
	const editIds = new Set(plan.edits.map((edit) => edit.entryId));
	const candidates = input.messages.filter((message) =>
		candidateIds.has(message.id),
	);
	// 一页一轮写切点前的历史；热区里要替换的条目另按条写一份。
	const archive = await archiveBranch(
		scope.agentDir,
		scope.sessionId,
		candidates,
		input.messages.filter((message) => editIds.has(message.id)),
	);
	const edits = plan.edits.filter((edit) => archive.byEntry.has(edit.entryId));

	// 预热也在同一个模型桥上跑：这次压缩用自己的采集，回复不会被它顶掉。
	const usage = scope.captureUsage();
	const result = await scope.summarizer.summarize({
		side: "phase",
		messages: withFocus(transcriptOf(candidates), input.focus),
		previous: await previousRecords(scope, candidates),
		complete: usage.complete,
		signal: input.signal ?? scope.signal,
		...(manual ? { manual: true } : {}),
	});
	if (result.outcome !== "ok") return noticeOf(result);

	const draft = buildDraft({
		config,
		plan: { ...plan, edits },
		summary: result.text,
		pages: archive,
		notes: await notesFor(scope, edits, byId),
		gitStatus: config.guidance.includeGitStatus
			? await scope.gitStatus()
			: undefined,
	});
	return { kind: "draft", draft, reply: usage.reply() };
}
