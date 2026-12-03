import { join } from "node:path";

/**
 * 纯路径解析：配置值与 home 都由调用方注入。
 * pi 主壳读 PI_CODING_AGENT_DIR 与 homedir 后调用它，Core 不碰进程环境。
 */
export function agentDir(configured: string | undefined, home: string): string {
	return configured === undefined || configured === ""
		? join(home, ".pi", "agent")
		: configured;
}

export function dataDir(agentDirectory: string): string {
	return join(agentDirectory, "pi-herdr-subagents-lite");
}

export function runsDir(agentDirectory: string): string {
	return join(dataDir(agentDirectory), "runs");
}

export function sessionsDir(agentDirectory: string): string {
	return join(dataDir(agentDirectory), "sessions");
}

export function outboxFile(agentDirectory: string): string {
	return join(dataDir(agentDirectory), "outbox.json");
}

export function configFile(agentDirectory: string): string {
	return join(dataDir(agentDirectory), "config.json");
}
