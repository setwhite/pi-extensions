import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HerdrClient, PaneState } from "pi-herdr-subagents-lite/herdr";
import type { RunMeta } from "pi-herdr-subagents-lite/protocol";
import {
	listRunMetas,
	readRunMeta,
	writeRunMeta,
} from "pi-herdr-subagents-lite/protocol";
import { main } from "../../src/cli/index.ts";
import type { CliDeps, Signal } from "../../src/cli/types.ts";
import { type CommandFake, commandFake } from "./command.ts";
import { type FakeClient, fakeClient } from "./fake-client.ts";

export interface CliEnv {
	root: string;
	home: string;
	agentDir: string;
	runsDir: string;
	sessionsDir: string;
	cwd: string;
	fake: FakeClient;
	/** 外部命令替身（如 agy）：隔离安装类命令，不真跑子进程。 */
	command: CommandFake;
	/** 假 herdr 里当前活着的 pane：占槽、等待与 inspect 都靠它判断僵尸。 */
	panes: PaneState[];
	out: string[];
	err: string[];
	exits: number[];
	stdin: { text: string };
	run(argv: string[]): Promise<number>;
	trigger(signal: Signal): void;
	writeMeta(meta: RunMeta): Promise<void>;
	readMeta(runDir: string): Promise<RunMeta | undefined>;
}

export interface CliEnvOptions {
	config?: Record<string, unknown>;
	/** null 表示不注入 HERDR_SOCKET_PATH，用来验证 not_in_herdr。 */
	socket?: string | null;
	cwd?: string;
	/** 与另一个进程共用同一套目录（模拟两个 agy2pi 进程）。 */
	root?: string;
	/** 注入外部命令替身，例如让 agy 缺失或失败。 */
	command?: CommandFake;
}

const roots: string[] = [];

export async function cleanupCli(): Promise<void> {
	for (const root of roots.splice(0)) {
		rmSync(root, { recursive: true, force: true });
	}
}

/** 一个 agy2pi 进程的边界：环境、标准流、时钟、信号与假 herdr 客户端。 */
export function cliEnv(options: CliEnvOptions = {}): CliEnv {
	const root = options.root ?? mkdtempSync(join(tmpdir(), "pi-herdr-cli-"));
	if (options.root === undefined) {
		roots.push(root);
	}
	const home = join(root, "home");
	const agentDir = join(root, "agent");
	const dataDir = join(agentDir, "pi-herdr-subagents-lite");
	const runsDir = join(dataDir, "runs");
	const sessionsDir = join(dataDir, "sessions");
	mkdirSync(runsDir, { recursive: true });
	mkdirSync(sessionsDir, { recursive: true });
	writeFileSync(
		join(dataDir, "config.json"),
		JSON.stringify({
			runRetentionMs: 0,
			stallWarnMs: 0,
			interruptGraceMs: 200,
			...options.config,
		}),
	);

	const fake = fakeClient();
	const command = options.command ?? commandFake();
	const panes: PaneState[] = [];
	const client: HerdrClient = {
		...fake.client,
		async listPanes() {
			return panes.map((pane) => ({ ...pane }));
		},
	};
	const out: string[] = [];
	const err: string[] = [];
	const exits: number[] = [];
	const stdin = { text: "" };
	const signals: Array<(signal: Signal) => void> = [];
	const env: Record<string, string | undefined> = {
		PI_CODING_AGENT_DIR: agentDir,
	};
	if (options.socket !== null) {
		env.HERDR_SOCKET_PATH = options.socket ?? "/tmp/herdr.sock";
	}
	const deps: CliDeps = {
		env,
		cwd: options.cwd ?? root,
		home,
		io: {
			out: (line) => out.push(line),
			err: (line) => err.push(line),
		},
		now: Date.now,
		readStdin: async () => stdin.text,
		openClient: () => client,
		runCommand: command.runCommand,
		exit: (code) => exits.push(code),
		onSignal: (handler) => signals.push(handler),
	};

	return {
		root,
		home,
		agentDir,
		runsDir,
		sessionsDir,
		cwd: deps.cwd,
		fake,
		command,
		panes,
		out,
		err,
		exits,
		stdin,
		run: (argv) => main(argv, deps),
		trigger(signal) {
			for (const handler of signals) {
				handler(signal);
			}
		},
		async writeMeta(meta) {
			await mkdir(meta.runDir, { recursive: true });
			await writeRunMeta(meta.runDir, meta);
		},
		readMeta: (runDir) => readRunMeta(runDir),
	};
}

/** 最新一条 run 的 runKey：测试里唯一 run 用。 */
export async function firstRunKey(runsDir: string): Promise<string> {
	const [meta] = await listRunMetas(runsDir);
	return meta?.runKey ?? "";
}
