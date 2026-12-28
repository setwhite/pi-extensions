import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { readGuidance } from "./guidance.ts";
import { configFile } from "./paths.ts";
import { isRaw, type Raw, Reader } from "./reader.ts";
import { CONFIG_KEYS, type Config } from "./types.ts";

export {
	agentDir,
	configFile,
	dataDir,
	fleetDir,
	fleetsDir,
	outboxFile,
	runsDir,
	sessionsDir,
} from "./paths.ts";
export type {
	Config,
	Guidance,
	GuidanceFace,
	ShutdownReason,
} from "./types.ts";
export { CONFIG_KEYS, SHUTDOWN_REASONS } from "./types.ts";

const DAY_MS = 86_400_000;

function parse(raw: Raw, file: string): Config {
	const reader = new Reader(raw);
	reader.unknownKeys(CONFIG_KEYS);
	const config: Config = {
		enabled: reader.boolean("enabled", true),
		toolName: reader.toolName(),
		excludeTools: reader.excludeTools(),
		maxConcurrent: reader.integer("maxConcurrent", 16, 1, 64),
		summaryMaxChars: reader.integer("summaryMaxChars", 2000, 200, 100_000),
		aggregateWindowMs: reader.integer("aggregateWindowMs", 500, 0, 10_000),
		interruptGraceMs: reader.integer("interruptGraceMs", 3000, 100, 60_000),
		stallWarnMs: reader.integer("stallWarnMs", 15 * 60_000, 0, 86_400_000),
		closeChildrenOn: reader.reasons(),
		runRetentionMs: reader.integer(
			"runRetentionMs",
			30 * DAY_MS,
			0,
			365 * DAY_MS,
		),
		guidance: readGuidance(raw.guidance, reader.problems),
	};
	if (reader.problems.length > 0) {
		throw new Error(`invalid config ${file}: ${reader.problems.join("; ")}`);
	}
	return config;
}

function parseText(text: string | undefined, file: string): Config {
	if (text === undefined) return parse({}, file);
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new Error(`invalid config ${file}: not valid JSON`);
	}
	if (!isRaw(parsed)) {
		throw new Error(`invalid config ${file}: expected a JSON object`);
	}
	return parse(parsed, file);
}

function missingConfig(error: NodeJS.ErrnoException): undefined {
	if (error.code !== "ENOENT") throw error;
	return undefined;
}

export function loadConfig(agentDirectory: string): Config {
	const file = configFile(agentDirectory);
	let text: string | undefined;
	try {
		text = readFileSync(file, "utf8");
	} catch (error) {
		text = missingConfig(error as NodeJS.ErrnoException);
	}
	return parseText(text, file);
}

export async function loadConfigAsync(agentDirectory: string): Promise<Config> {
	const file = configFile(agentDirectory);
	return parseText(await readFile(file, "utf8").catch(missingConfig), file);
}
