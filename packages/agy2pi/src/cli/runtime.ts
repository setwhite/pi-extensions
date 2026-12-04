import { resolve } from "node:path";
import type { Config } from "pi-herdr-subagents-lite/config";
import {
	agentDir,
	loadConfig,
	runsDir,
	sessionsDir,
} from "pi-herdr-subagents-lite/config";
import type { HerdrClient } from "pi-herdr-subagents-lite/herdr";
import { errorText, readTextFile } from "pi-herdr-subagents-lite/protocol";
import type { RunService } from "pi-herdr-subagents-lite/run";
import { CliError } from "./errors.ts";
import { paneIds } from "./panes.ts";
import type { CliDeps, CliIo, TextSource } from "./types.ts";

export interface Runtime {
	deps: CliDeps;
	io: CliIo;
	config: Config;
	cwd: string;
	runsDir: string;
	sessionsDir: string;
	workspaceId?: string;
	now(): number;
	text(source: TextSource, flag: string): Promise<string>;
	/** 必需 herdr 的命令走它：缺 socket 直接 not_in_herdr。 */
	client(): HerdrClient;
	/** 可选 herdr 的命令走它：没 socket 或连不上就返回 undefined。 */
	panes(): Promise<Set<string> | undefined>;
	track(client: HerdrClient, service?: RunService): void;
	dispose(): void;
}

export function createRuntime(deps: CliDeps): Runtime {
	const directory = agentDir(deps.env.PI_CODING_AGENT_DIR, deps.home);
	const config = loadConfig(directory);
	let opened: HerdrClient | undefined;
	let service: RunService | undefined;

	deps.onSignal((signal) => {
		// 信号只收自己的摊子：不关子 pane、不把 run.json 改成 cancelled。
		service?.shutdown();
		opened?.close();
		deps.exit(signal === "SIGINT" ? 130 : 143);
	});

	const client = (): HerdrClient => {
		if (opened !== undefined) {
			return opened;
		}
		const socket = deps.env.HERDR_SOCKET_PATH;
		if (socket === undefined || socket === "") {
			throw new CliError(
				"not_in_herdr",
				"HERDR_SOCKET_PATH is not set; run agy2pi inside a herdr pane",
			);
		}
		opened = deps.openClient(socket);
		return opened;
	};

	const runtime: Runtime = {
		deps,
		io: deps.io,
		config,
		cwd: resolve(deps.cwd),
		runsDir: runsDir(directory),
		sessionsDir: sessionsDir(directory),
		now: () => deps.now(),
		async text(source: TextSource, flag: string): Promise<string> {
			if (source.kind === "text") {
				return source.value;
			}
			if (source.kind === "stdin") {
				return await deps.readStdin();
			}
			try {
				return await readTextFile(source.path);
			} catch (error) {
				throw new CliError(
					"read_failed",
					`${flag} ${source.path}: ${errorText(error)}`,
				);
			}
		},
		client,
		async panes(): Promise<Set<string> | undefined> {
			if ((deps.env.HERDR_SOCKET_PATH ?? "") === "") {
				return undefined;
			}
			try {
				return paneIds(await client().listPanes());
			} catch {
				return undefined;
			}
		},
		track(active, running) {
			opened = active;
			service = running;
		},
		dispose() {
			service?.shutdown();
			opened?.close();
		},
	};
	const workspace = deps.env.HERDR_WORKSPACE_ID;
	if (workspace !== undefined && workspace !== "") {
		runtime.workspaceId = workspace;
	}
	return runtime;
}
