/**
 * 配置模块：读取 `<agent dir>/pi-web-search-lite/config.json`，校验并 clamp。
 * - 文件缺失 = 全默认值；JSON 损坏或字段非法 = 抛 Error（消息含文件路径与字段路径）。
 * - API key 合并：API_KEY_ENV_KEYS 环境变量优先于文件里的 apiKeys。
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	CONFIG_FILE_NAME,
	CONFIG_SUBPATH,
	type Raw,
	type ResolvedConfig,
	SPILL_SUBPATH,
} from "./schema.ts";
import { buildConfig } from "./validate.ts";

export * from "./schema.ts";

export interface LoadConfigOptions {
	agentDir: string;
	/** 配置文件绝对路径；缺省在 agent 目录下查找。 */
	configPath?: string;
	/** 环境变量来源；测试可注入。 */
	env?: NodeJS.ProcessEnv;
}

/** 读取并校验配置；文件不存在时返回全默认值。校验失败抛 Error。 */
export function loadConfig(options: LoadConfigOptions): ResolvedConfig {
	const env = options.env ?? process.env;
	const dataDir = join(options.agentDir, CONFIG_SUBPATH);
	const configPath = options.configPath ?? join(dataDir, CONFIG_FILE_NAME);
	const errors: string[] = [];
	const config = buildConfig(readRawConfig(configPath), env, errors);
	if (errors.length > 0) {
		const lines = errors.map((item) => `- ${item}`).join("\n");
		throw new Error(
			`${configPath}: ${errors.length} invalid field(s):\n${lines}`,
		);
	}
	return { ...config, spillRoot: join(dataDir, SPILL_SUBPATH) };
}

function readRawConfig(configPath: string): Raw {
	let text: string;
	try {
		text = readFileSync(configPath, "utf-8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
		throw new Error(
			`cannot read config file ${configPath}: ${errorText(error)}`,
		);
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		throw new Error(
			`config file ${configPath} is not valid JSON: ${errorText(error)}`,
		);
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		throw new Error(
			`config file ${configPath} must be a JSON object at the top level`,
		);
	}
	return parsed as Raw;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
