import type {
	ChildResult,
	Envelope,
	ErrorKind,
	RunStatus,
} from "../protocol/index.ts";
import { outputPath } from "../protocol/index.ts";
import { truncateSummary } from "./rules.ts";

/** buildEnvelope 只读记录的这几个字段：避免把整个 RunRecord 拖进纯装配函数。 */
export interface EnvelopeSource {
	id: string;
	runKey: string;
	status: RunStatus;
	runDir: string;
	seq: number;
	worktree?: { path: string };
}

/** 软静音提醒：不改 run 状态，也不代表完成；只带白名单字段。 */
export function buildStallEnvelope(
	record: EnvelopeSource,
	silentMs: number,
): Envelope {
	return {
		id: record.id,
		status: record.status,
		runKey: record.runKey,
		seq: record.seq,
		paths: {},
		notice: "stalled",
		silentMs,
	};
}

/** 失败信封：保留 worktree 指针供人工接管，errorKind 告诉主代理能不能重试。 */
export function buildErrorEnvelope(
	record: EnvelopeSource,
	message: string,
	errorKind: ErrorKind | undefined,
): Envelope {
	const envelope = buildEnvelope(record, undefined, 0);
	envelope.summary = message;
	if (errorKind !== undefined) {
		envelope.errorKind = errorKind;
	}
	return envelope;
}

export function buildEnvelope(
	record: EnvelopeSource,
	result: ChildResult | undefined,
	limit: number,
): Envelope {
	const paths: Envelope["paths"] = {};
	if (record.worktree !== undefined) {
		paths.worktree = record.worktree.path;
	}
	const envelope: Envelope = {
		id: record.id,
		status: record.status,
		runKey: record.runKey,
		seq: result?.seq ?? record.seq,
		paths,
	};
	const text = result?.text;
	if (text !== undefined && text.trim() !== "") {
		const { summary, truncated } = truncateSummary(text, limit);
		envelope.summary = summary;
		// 非空回复始终带本回合文件的绝对路径，短回复也能直接把指针交给下一个子代理。
		envelope.paths.output =
			result?.output ?? outputPath(record.runDir, result?.seq ?? record.seq);
		if (truncated) {
			envelope.truncated = true;
		}
	}
	if (result?.questions !== undefined && result.questions.length > 0) {
		envelope.questions = result.questions;
	}
	return envelope;
}
