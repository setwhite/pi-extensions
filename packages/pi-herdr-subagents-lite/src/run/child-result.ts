import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { outputPath, questionsPath, resultPath } from "./paths.ts";
import {
	type ChildResult,
	type ChildResultState,
	readChildResult,
} from "./result.ts";
import type { ChildQuestion } from "./state.ts";

const RENAME_ATTEMPTS = 5;
const RETRY_BASE_MS = 20;

export interface AtomicIo {
	rename(from: string, to: string): Promise<void>;
	delay(ms: number): Promise<void>;
}

export interface ChildResultInput {
	state: ChildResultState;
	text?: string;
	questions?: ChildQuestion[];
	limit: number;
	now?: number;
	/** 只有测试会注入：验证 output.md 与 result.json 走同一条原子写路径。 */
	io?: AtomicIo;
}

function sleep(ms: number): Promise<void> {
	return new Promise<void>((resolve) => {
		const timer = setTimeout(resolve, ms);
		timer.unref?.();
	});
}

const DEFAULT_IO: AtomicIo = { rename, delay: sleep };

async function readQuestions(
	runDir: string,
): Promise<ChildQuestion[] | undefined> {
	let raw: string;
	try {
		raw = await readFile(questionsPath(runDir), "utf8");
	} catch {
		return undefined;
	}
	try {
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed) && parsed.length > 0
			? (parsed as ChildQuestion[])
			: undefined;
	} catch {
		return undefined;
	}
}

function isBusy(error: unknown): boolean {
	const code = (error as NodeJS.ErrnoException).code;
	return code === "EPERM" || code === "EBUSY";
}

async function replace(
	temp: string,
	path: string,
	io: AtomicIo,
): Promise<void> {
	for (let attempt = 0; ; attempt += 1) {
		try {
			await io.rename(temp, path);
			return;
		} catch (error) {
			// Windows 上目标文件被短暂占用时 rename 会回 EPERM / EBUSY：退避重试有限次。
			if (!isBusy(error) || attempt + 1 >= RENAME_ATTEMPTS) {
				throw error;
			}
			await io.delay(RETRY_BASE_MS * 2 ** attempt);
		}
	}
}

let tempCounter = 0;

/**
 * 原子替换：临时文件名带 pid、自增序号与随机后缀，并发写同名目标不会互相删掉对方的临时文件。
 * output.md 与 result.json 走同一条路径，父侧永远读不到半截文件。
 */
export async function writeAtomic(
	path: string,
	body: string,
	io: AtomicIo = DEFAULT_IO,
): Promise<void> {
	tempCounter += 1;
	const suffix = Math.random().toString(36).slice(2, 10);
	const temp = `${path}.${process.pid}.${tempCounter}.${suffix}.tmp`;
	try {
		await writeFile(temp, body, "utf8");
		await replace(temp, path, io);
	} catch (error) {
		await rm(temp, { force: true }).catch(() => undefined);
		throw error;
	}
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
	if (input.text !== undefined) {
		payload.text = input.text;
		if (input.text.length > input.limit) {
			const file = outputPath(runDir);
			await writeAtomic(file, input.text, input.io);
			payload.output = file;
		}
	}
	await writeAtomic(resultPath(runDir), JSON.stringify(payload), input.io);
	return payload.seq;
}

/** 父代理回答后清掉待答问题，下一次 turn_end 才写回 turn_end。 */
export async function clearChildQuestions(runDir: string): Promise<void> {
	await rm(questionsPath(runDir), { force: true });
}
