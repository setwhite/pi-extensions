import { readFileSync } from "node:fs";
import { buildConfig } from "./build.ts";
import { DEFAULTS } from "./defaults.ts";
import { absoluteDir, legacyConfigPath, resolveConfigPath } from "./paths.ts";
import { isRecord } from "./reader.ts";
import type { Config, Fault, LoadOptions } from "./types.ts";

/** 读 <agentDir>/pi-demand-compact/config.json。只读，绝不写回。 */
export function loadConfig(options: LoadOptions = {}): Config {
	let path = resolveConfigPath(options);
	let source = readConfigSource(path);
	if (source === undefined && options.configPath === undefined) {
		path = legacyConfigPath(options);
		source = readConfigSource(path);
	}
	if (source === undefined) return structuredClone(DEFAULTS);

	let parsed: unknown;
	try {
		parsed = JSON.parse(source);
	} catch (error) {
		throw invalidConfig(path, [
			{
				path: "<root>",
				message: `invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
			},
		]);
	}

	const faults: Fault[] = [];
	const config = buildConfig(parsed, faults);
	if (faults.length > 0) throw invalidConfig(path, faults);
	return {
		...config,
		pages: { ...config.pages, dir: absoluteDir(config.pages.dir) },
	};
}

function readConfigSource(path: string): string | undefined {
	try {
		return readFileSync(path, "utf8");
	} catch (error) {
		if (isRecord(error) && error.code === "ENOENT") return undefined;
		throw error;
	}
}

function invalidConfig(path: string, faults: readonly Fault[]): Error {
	const lines = faults.map((fault) => `  ${fault.path}: ${fault.message}`);
	return new Error(`pi-demand-compact config ${path}:\n${lines.join("\n")}`);
}
