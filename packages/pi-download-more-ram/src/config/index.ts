import { configFile, readConfigSource } from "./reader.ts";
import { parseConfig } from "./schema.ts";
import { type Config, DEFAULTS } from "./settings.ts";

export { agentDir, configFile, dataDir } from "./reader.ts";
export type {
	Config,
	Mode,
	ModelThinkingLevel,
	ThinkingLevel,
} from "./settings.ts";
export { DEFAULTS } from "./settings.ts";

/**
 * 读 <agentDir>/pi-download-more-ram/config.json。只读，绝不写回。
 * 文件缺失时返回一份默认值副本，调用方改不到共享常量。
 */
export function loadConfig(agentDirectory: string): Config {
	const file = configFile(agentDirectory);
	const source = readConfigSource(file);
	return source === undefined
		? structuredClone(DEFAULTS)
		: parseConfig(source, file);
}
