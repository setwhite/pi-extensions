import { readFile, rm } from "node:fs/promises";
import type { AtomicIo } from "./atomic.ts";
import { writeAtomic } from "./atomic.ts";
import { outputPath, questionsPath, resultPath } from "./paths.ts";
import {
	type ChildQuestion,
	type ChildResult,
	type ChildResultState,
	type ErrorKind,
	readChildResult,
} from "./result.ts";

export interface ChildResultInput {
	state: ChildResultState;
	text?: string;
	questions?: ChildQuestion[];
	errorKind?: ErrorKind;
	errorMessage?: string;
	now?: number;
	/** 只有测试会注入：验证 output 与 result.json 走同一条原子写路径。 */
	io?: AtomicIo;
}

async function readQuestions(
	runDir: string,
): Promise<ChildQuestion[] | undefined> {
	let raw: string;
	try {
		raw = await readFile(questionsPath(runDir), "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw error;
	}
	const parsed: unknown = JSON.parse(raw);
	if (!Array.isArray(parsed) || !parsed.length)
		throw new Error("invalid questions.json");
	return parsed;
}

/**
 * 子侧唯一的结果出口：原子替换 result.json，seq 单调递增。
 * 父侧只在 idle/done/blocked 时读它，此时 agent_settled 尚未上报，文件必然已写完。
 */
export async function writeChildResult(
	runDir: string,
	input: ChildResultInput,
): Promise<number> {
	const previous = await readChildResult(runDir);
	if (input.state === "needs_input" && input.questions !== undefined) {
		await writeAtomic(
			questionsPath(runDir),
			JSON.stringify(input.questions),
			input.io,
		);
	}
	// 提问后的续写回合不能把 needs_input 盖成 turn_end，否则父代理就看不到问题了。
	const pending = await readQuestions(runDir);
	const payload: ChildResult = {
		seq: (previous?.seq ?? 0) + 1,
		state: pending === undefined ? input.state : "needs_input",
		at: input.now ?? Date.now(),
	};
	if (pending !== undefined) {
		payload.questions = pending;
	}
	if (input.text !== undefined && input.text.trim() !== "") {
		// 非空回复一律按回合落盘：摘要看 result.json / 信封，传完整原文靠这个指针。
		const file = outputPath(runDir, payload.seq);
		await writeAtomic(file, input.text, input.io);
		payload.text = input.text;
		payload.output = file;
	}
	if (input.errorKind !== undefined) {
		payload.errorKind = input.errorKind;
	}
	if (input.errorMessage !== undefined) {
		payload.errorMessage = input.errorMessage;
	}
	await writeAtomic(resultPath(runDir), JSON.stringify(payload), input.io);
	return payload.seq;
}

/** 父代理回答后清掉待答问题，下一次 turn_end 才写回 turn_end。 */
export async function clearChildQuestions(runDir: string): Promise<void> {
	await rm(questionsPath(runDir), { force: true });
}
