import type { HerdrClient } from "pi-herdr-subagents-lite/herdr";

export interface CliIo {
	out(line: string): void;
	err(line: string): void;
}

export type Signal = "SIGINT" | "SIGTERM";

/** 进程边界：环境变量、标准流、时钟与信号都由调用方注入，命令函数只认它。 */
export interface CliDeps {
	env: Record<string, string | undefined>;
	cwd: string;
	home: string;
	io: CliIo;
	now(): number;
	readStdin(): Promise<string>;
	openClient(endpoint: string): HerdrClient;
	exit(code: number): void;
	onSignal(handler: (signal: Signal) => void): void;
}

/** 一段任务文本：来自参数、文件或 stdin，三者互斥。 */
export type TextSource =
	| { kind: "text"; value: string }
	| { kind: "file"; path: string }
	| { kind: "stdin" };
