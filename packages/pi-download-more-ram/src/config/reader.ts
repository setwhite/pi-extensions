import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * 纯路径：配置值与 home 都由调用方注入。扩展壳读 PI_CODING_AGENT_DIR 与 home 后调用它，
 * 核里不碰环境变量，也不碰时钟。
 */
export function agentDir(configured: string | undefined, home: string): string {
	return configured === undefined || configured === ""
		? join(home, ".pi", "agent")
		: configured;
}

export function dataDir(agentDirectory: string): string {
	return join(agentDirectory, "pi-download-more-ram");
}

export function configFile(agentDirectory: string): string {
	return join(dataDir(agentDirectory), "config.json");
}

/** 同步读单文件。缺失交给调用方取默认值，其余 IO 错误照抛。 */
export function readConfigSource(file: string): string | undefined {
	try {
		return readFileSync(file, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}
