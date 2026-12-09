import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { LoadOptions } from "./types.ts";

/** 配置目录：环境变量优先，空串与缺失都退回 ~/.pi/agent。 */
export function agentDir(env: NodeJS.ProcessEnv = process.env): string {
	const configured = env.PI_CODING_AGENT_DIR?.trim();
	return configured === undefined || configured === ""
		? join(homedir(), ".pi", "agent")
		: resolve(configured);
}

export function dataDir(agentDirectory: string): string {
	return join(agentDirectory, "pi-download-more-ram");
}

export function resolveConfigPath(options: LoadOptions = {}): string {
	if (options.configPath !== undefined) return resolve(options.configPath);
	return join(dataDir(agentDir(options.env)), "config.json");
}
