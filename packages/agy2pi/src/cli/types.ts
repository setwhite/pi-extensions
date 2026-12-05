import type { HerdrClient } from "pi-herdr-subagents-lite/herdr";

export interface CliIo {
	out(line: string): void;
	err(line: string): void;
}

export type Signal = "SIGINT" | "SIGTERM";

/** 一条外部命令：命令、参数与工作目录，够下单条子进程。 */
export interface CommandCall {
	command: string;
	args: string[];
	cwd: string;
}

/** 子进程结果：非 0 退出也算正常返回，只把「找不到可执行文件」留给 reject。 */
export interface CommandResult {
	code: number;
	stdout: string;
	stderr: string;
}

/** 外部命令 seam：agy plugin install 走它，测试用替身。 */
export type RunCommand = (call: CommandCall) => Promise<CommandResult>;

/** 进程边界：环境变量、标准流、时钟与信号都由调用方注入，命令函数只认它。 */
export interface CliDeps {
	env: Record<string, string | undefined>;
	cwd: string;
	home: string;
	io: CliIo;
	now(): number;
	readStdin(): Promise<string>;
	openClient(endpoint: string): HerdrClient;
	runCommand: RunCommand;
	exit(code: number): void;
	onSignal(handler: (signal: Signal) => void): void;
}

/** 一段任务文本：来自参数、文件或 stdin，三者互斥。 */
export type TextSource =
	| { kind: "text"; value: string }
	| { kind: "file"; path: string }
	| { kind: "stdin" };
