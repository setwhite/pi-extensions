import {
	buildDraft,
	type CompactionDraft,
	planCompaction,
} from "../compaction/index.ts";
import type { SummaryResult } from "../summary/index.ts";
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
}

export type CommitOutcome =
	| {
			kind: "skipped";
			reason:
				| "below_watermark"
				| "nothing_to_archive"
				| "cooling_down"
				| "aborted";
	  }
	| { kind: "notice"; message: string }
	| { kind: "draft"; draft: CompactionDraft; reply?: ModelReply };

const CIRCUIT_NOTICE =
	"pi-download-more-ram: summary circuit is open after repeated failures. Run /compact to try once, or restart pi.";

/** spec 的失败路径表：只有未配模型、熔断、整链失败要回一条可见提示。 */
function noticeOf(result: SummaryResult): CommitOutcome {
	if (result.outcome === "unconfigured") {
		return { kind: "notice", message: result.reminder };
	}
	if (result.outcome === "circuit_open") {
		return { kind: "notice", message: CIRCUIT_NOTICE };
	}
	if (result.outcome === "failed") {
		return {
			kind: "notice",
			message: `pi-download-more-ram: summary failed (${result.tried.join(", ")}). Skipping this compaction.`,
		};
	}
	// 外部取消（切分支、shutdown）不是失败：静默收手，不提示、不计数。
	if (result.outcome === "aborted")
		return { kind: "skipped", reason: "aborted" };
	if (result.outcome === "cooling_down") {
		return { kind: "skipped", reason: "cooling_down" };
	}
	return { kind: "skipped", reason: "nothing_to_archive" };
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

	const byId = new Map(input.messages.map((message) => [message.id, message]));
	const candidateIds = new Set(plan.candidates.map((entry) => entry.id));
	const editIds = new Set(plan.edits.map((edit) => edit.entryId));
	const candidates = input.messages.filter((message) =>
		candidateIds.has(message.id),
	);
	const targets = input.messages.filter(
		(message) => candidateIds.has(message.id) || editIds.has(message.id),
	);
	const pages = await archiveBranch(scope.agentDir, scope.sessionId, targets);
	const edits = plan.edits.filter((edit) => pages.has(edit.entryId));
	// 指针只需要一张代表页：取第一个候选的落盘路径，后面的事实由摘要正文承担。
	const primaryColdPage = candidates
		.map((message) => pages.get(message.id)?.path)
		.find((path) => path !== undefined);
	if (primaryColdPage === undefined)
		return { kind: "skipped", reason: "nothing_to_archive" };

	// 预热也在同一个模型桥上跑：这次压缩用自己的采集，回复不会被它顶掉。
	const usage = scope.captureUsage();
	const result = await scope.summarizer.summarize({
		side: "phase",
		messages: withFocus(transcriptOf(candidates), input.focus),
		previous: await previousRecords(scope, candidates),
		coldPagePath: primaryColdPage,
		complete: usage.complete,
		signal: scope.signal,
		...(manual ? { manual: true } : {}),
	});
	if (result.outcome !== "ok") return noticeOf(result);

	const draft = buildDraft({
		config,
		plan: { ...plan, edits },
		summary: result.text,
		pages: new Map([...pages].map(([id, page]) => [id, page.path] as const)),
		notes: await notesFor(scope, edits, byId),
		gitStatus: config.guidance.includeGitStatus
			? await scope.gitStatus()
			: undefined,
	});
	return { kind: "draft", draft, reply: usage.reply() };
}
