import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type { LoadOptions } from "./types.ts";

/** 配置目录：环境变量优先，空串与缺失都退回 ~/.pi/agent。 */
export function agentDir(env: NodeJS.ProcessEnv = process.env): string {
	const configured = env.PI_CODING_AGENT_DIR?.trim();
	return configured === undefined || configured === ""
		? join(homedir(), ".pi", "agent")
		: resolve(configured);
}

/** 相对 pages.dir 转绝对路径；`~` 展开家目录，绝对路径与空串（用 agent 目录）原样保留。 */
export function absoluteDir(dir: string): string {
	if (dir === "") return dir;
	const expanded = expandHome(dir);
	return isAbsolute(expanded) ? expanded : resolve(expanded);
}

/** 家目录前缀：`~`、`~/`、`~\`；`~user` 不算。 */
export function isHomePath(dir: string): boolean {
	return dir === "~" || dir.startsWith("~/") || dir.startsWith("~\\");
}

function expandHome(dir: string): string {
	if (dir === "~") return homedir();
	return isHomePath(dir) ? join(homedir(), dir.slice(2)) : dir;
}

export function dataDir(agentDirectory: string): string {
	return join(agentDirectory, "pi-demand-compact");
}

export const LEGACY_NAME = "pi-download-more-ram";

export function legacyConfigPath(options: LoadOptions): string {
	return join(agentDir(options.env), LEGACY_NAME, "config.json");
}

export function resolveConfigPath(options: LoadOptions = {}): string {
	if (options.configPath !== undefined) return resolve(options.configPath);
	return join(dataDir(agentDir(options.env)), "config.json");
}
