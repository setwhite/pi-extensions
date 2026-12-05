import { homedir } from "node:os";
import {
	createHerdrClient,
	socketEndpoint,
} from "pi-herdr-subagents-lite/herdr";
import { type Command, USAGE } from "./args.ts";
import { CliError, fail } from "./errors.ts";
import { execCommand } from "./exec.ts";
import { inspectCommand, parseInspect } from "./inspect.ts";
import { installPluginCommand, parseInstallPlugin } from "./install.ts";
import { createRuntime, type Runtime } from "./runtime.ts";
import { parseSpawn, spawnCommand } from "./spawn.ts";
import { parseSteer, steerCommand } from "./steer.ts";
import { parseStop, stopCommand } from "./stop.ts";
import type { CliDeps } from "./types.ts";
import { parseWait, waitCommand } from "./wait.ts";

function parseCommand(argv: string[]): Command {
	const [name, ...rest] = argv;
	if (name === "spawn") {
		return parseSpawn(rest);
	}
	if (name === "steer") {
		return parseSteer(rest);
	}
	if (name === "wait") {
		return parseWait(rest);
	}
	if (name === "stop") {
		return parseStop(rest);
	}
	if (name === "inspect") {
		return parseInspect(rest);
	}
	if (name === "install-plugin") {
		return parseInstallPlugin(rest);
	}
	throw new CliError("invalid_args", USAGE);
}

function runCommand(runtime: Runtime, command: Command): Promise<number> {
	switch (command.name) {
		case "spawn":
			return spawnCommand(runtime, command);
		case "steer":
			return steerCommand(runtime, command);
		case "wait":
			return waitCommand(runtime, command);
		case "stop":
			return stopCommand(runtime, command);
		case "inspect":
			return inspectCommand(runtime, command);
		case "install-plugin":
			return installPluginCommand(runtime, command);
	}
}

/**
 * 无宿主 CLI 的唯一出口：参数错、环境缺与子代理业务失败分开报。
 * 退出码 0 覆盖子代理 done / needs_input / failed 与接管让位；调用层错误恒为 1。
 */
export async function main(argv: string[], deps: CliDeps): Promise<number> {
	try {
		const command = parseCommand(argv);
		const runtime = createRuntime(deps);
		try {
			return await runCommand(runtime, command);
		} finally {
			// 退出前只收自己的连接与 watcher：不关子 pane，不动 run.json。
			runtime.dispose();
		}
	} catch (error) {
		return fail(deps.io, error);
	}
}

/** 真实进程边界：环境变量、stdin、时钟、信号与退出码都在这里接上。 */
export function processDeps(): CliDeps {
	return {
		env: process.env,
		cwd: process.cwd(),
		home: homedir(),
		io: {
			out: (line) => process.stdout.write(`${line}\n`),
			err: (line) => process.stderr.write(`${line}\n`),
		},
		now: Date.now,
		async readStdin() {
			const chunks: Buffer[] = [];
			for await (const chunk of process.stdin) {
				chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
			}
			return Buffer.concat(chunks).toString("utf8");
		},
		openClient: (endpoint) => createHerdrClient(socketEndpoint(endpoint)),
		runCommand: execCommand,
		exit: (code) => process.exit(code),
		onSignal(handler) {
			process.on("SIGINT", () => handler("SIGINT"));
			process.on("SIGTERM", () => handler("SIGTERM"));
		},
	};
}
