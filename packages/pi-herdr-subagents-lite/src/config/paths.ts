import { join } from "node:path";

/** CLI 的路径回退：配置值与 home 由调用方注入，Core 不读进程环境。 */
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

export function fleetsDir(agentDirectory: string): string {
	return join(dataDir(agentDirectory), "fleets");
}

/** 每个父会话一个目录，和 runs、sessions 用同一套过期清理。 */
export function fleetDir(agentDirectory: string, sessionId: string): string {
	return join(fleetsDir(agentDirectory), sessionId);
}

export function outboxFile(agentDirectory: string): string {
	return join(dataDir(agentDirectory), "outbox.json");
}

export function configFile(agentDirectory: string): string {
	return join(dataDir(agentDirectory), "config.json");
}
