import { homedir } from "node:os";
import { join } from "node:path";

export function agentDir(): string {
	const configured = process.env.PI_CODING_AGENT_DIR;
	return configured === undefined || configured === ""
		? join(homedir(), ".pi", "agent")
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
