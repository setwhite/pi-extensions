import { readFile } from "node:fs/promises";
import { resultPath } from "./paths.ts";
import type { RunStatus } from "./status.ts";

/** waiting：本回合结束了，但它派出的子代理还没完，之后还会有新回合。 */
export type ChildResultState = "turn_end" | "needs_input" | "error" | "waiting";
const STATES: readonly unknown[] = [
	"turn_end",
	"needs_input",
	"error",
	"waiting",
];

/** 父代理据此决定怎么处理失败：限额不能盲目重试，中止要人看一眼。 */
export type ErrorKind = "rate_limited" | "aborted" | "error";

export interface ChildQuestion {
	question: string;
	context?: string;
	options?: string[];
}

export interface ChildResult {
	seq: number;
	state: ChildResultState;
	text?: string;
	questions?: ChildQuestion[];
	/** 非空回复整段落盘的路径：`output-<seq>.md`。 */
	output?: string;
	errorKind?: ErrorKind;
	errorMessage?: string;
	at?: number;
}

export interface Envelope {
	id: string;
	status: RunStatus;
	/** 投递身份：同一次 run 的同一份结果只投一次。不渲染进模型面。 */
	runKey?: string;
	seq?: number;
	summary?: string;
	truncated?: boolean;
	/** 只放父代理要动手的路径；子会话与 run 目录一律不给模型面。 */
	paths: { worktree?: string; output?: string };
	questions?: ChildQuestion[];
	/** 结构化失败分类：模型面只给分类与精简原因。 */
	errorKind?: ErrorKind;
	/** 软静音提醒：不改变 run 状态，也不代表完成。 */
	notice?: "stalled";
	silentMs?: number;
	/** 本回合吃进去的上游结果。上游完成时没有单独通知，在这里补上指针。 */
	inputs?: Array<{ id: string; output?: string }>;
	/** 同一回合重试时区分投递身份：没跑起来的回合不推进 seq。 */
	attempt?: number;
	/** 还在等这个结果的子代理。它不完成，它们不会开始。 */
	blocking?: string[];
}

export async function readChildResult(
	runDir: string,
): Promise<ChildResult | undefined> {
	let raw: string;
	try {
		raw = await readFile(resultPath(runDir), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw error;
	}
	const parsed: Partial<ChildResult> | null = JSON.parse(raw);
	if (
		!parsed ||
		typeof parsed.seq !== "number" ||
		!Number.isSafeInteger(parsed.seq) ||
		parsed.seq < 1 ||
		!STATES.includes(parsed.state) ||
		(parsed.text !== undefined && typeof parsed.text !== "string")
	)
		throw new Error("invalid result.json");
	return parsed as ChildResult;
}
