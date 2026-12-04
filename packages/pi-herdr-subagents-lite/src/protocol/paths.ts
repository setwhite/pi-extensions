import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const SHORT_ID_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const SHORT_ID_LENGTH = 8;
const TIMESTAMP_WIDTH = 13;

export interface RunKeyInput {
	id: string;
	/** 毫秒时间戳；补零到定宽，保证字典序等于先后顺序。 */
	now: number;
	/** 短随机串的来源：同毫秒内的并行 spawn 靠它分开目录。 */
	random: () => number;
}

function shortIdOf(random: () => number): string {
	let token = "";
	for (let index = 0; index < SHORT_ID_LENGTH; index++) {
		const pick = Math.floor(random() * SHORT_ID_ALPHABET.length);
		token +=
			SHORT_ID_ALPHABET[
				Math.min(Math.max(pick, 0), SHORT_ID_ALPHABET.length - 1)
			];
	}
	return token;
}

/**
 * 每次 spawn 一个唯一目录名：`<毫秒时间戳>-<短随机串>-<id>`。
 * 目录名只由 runKey 决定：同名 id 在别的父会话或并行 spawn 里不会再共用目录与会话。
 */
export function runKeyOf(input: RunKeyInput): string {
	const stamp = `${Math.trunc(input.now)}`.padStart(TIMESTAMP_WIDTH, "0");
	return `${stamp}-${shortIdOf(input.random)}-${input.id}`;
}

export function runDirOf(runsDir: string, runKey: string): string {
	return join(runsDir, runKey);
}

/** 会话与产物分家：产物目录会被交给父代理，会话不能住在同一棵树下。 */
export function sessionDirOf(sessionsDir: string, runKey: string): string {
	return join(sessionsDir, runKey);
}

export function sessionFileOf(sessionDir: string): string {
	return join(sessionDir, "session.jsonl");
}

export function resultPath(runDir: string): string {
	return join(runDir, "result.json");
}

export function questionsPath(runDir: string): string {
	return join(runDir, "questions.json");
}

/** 跨进程状态：无宿主 CLI 与 pi 扩展共用同一份 run 记录。 */
export function metaPath(runDir: string): string {
	return join(runDir, "run.json");
}

/** 每回合一个文件：seq 就是该回合 result.json 的序号，后续 steer 不会覆盖前序答案。 */
export function outputPath(runDir: string, seq: number): string {
	return join(runDir, `output-${seq}.md`);
}

export async function ensureDir(dir: string): Promise<void> {
	await mkdir(dir, { recursive: true });
}
