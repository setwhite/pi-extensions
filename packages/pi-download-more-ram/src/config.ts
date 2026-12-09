import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type LogLevel = "silent" | "warn" | "debug";

export type Config = {
	watermark: { tokens: number; reserveTokens: number; enabled: boolean };
	hotZone: { tokens: number; maxToolResultTokens: number };
	pages: {
		minTokens: number;
		maxBytes: number;
		dir: string;
		retentionDays: number;
	};
	index: {
		budgetTokens: number;
		maxAnchorChars: number;
		maxPointerChars: number;
	};
	prewarm: { retries: number; backoffMs: number; waitMs: number };
	compaction: {
		takeoverAuto: boolean;
		takeoverManual: boolean;
		maxSkips: number;
	};
	prompt: {
		pagesHeader: string;
		pointer: string;
		pageHeading: string;
		taskLine: string;
		archived: string;
	};
	log: { level: LogLevel };
};

export const DEFAULTS: Config = {
	watermark: { tokens: 131_072, reserveTokens: 16_384, enabled: true },
	hotZone: { tokens: 32_768, maxToolResultTokens: 8_192 },
	pages: {
		minTokens: 16_384,
		maxBytes: 49_152,
		dir: "",
		retentionDays: 7,
	},
	index: { budgetTokens: 8_192, maxAnchorChars: 40, maxPointerChars: 60 },
	prewarm: { retries: 3, backoffMs: 2_000, waitMs: 180_000 },
	compaction: { takeoverAuto: true, takeoverManual: true, maxSkips: 3 },
	prompt: {
		pagesHeader: "## Pages",
		pointer: "When checking {topic}, read `{path}`",
		pageHeading: "# {id}",
		taskLine: "task: {task}",
		archived: "When checking {about}, read `{path}`",
	},
	log: { level: "warn" },
};

export type LoadOptions = {
	configPath?: string;
	env?: NodeJS.ProcessEnv;
};

const LOG_LEVELS = ["silent", "warn", "debug"] as const;

type Raw = Record<string, unknown>;
type Fault = { path: string; message: string };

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

/** 读 <agentDir>/pi-download-more-ram/config.json。只读，绝不写回。 */
export function loadConfig(options: LoadOptions = {}): Config {
	const path = resolveConfigPath(options);
	const source = readConfigSource(path);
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
	return config;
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
	return new Error(`pi-download-more-ram config ${path}:\n${lines.join("\n")}`);
}

function buildConfig(input: unknown, faults: Fault[]): Config {
	if (!isRecord(input)) {
		faults.push({
			path: "<root>",
			message: `expected an object, got ${describe(input)}`,
		});
		return structuredClone(DEFAULTS);
	}

	const root = new Reader("", input, faults);
	root.unknown(Object.keys(DEFAULTS));

	const watermark = root.group("watermark");
	watermark.unknown(["tokens", "reserveTokens", "enabled"]);

	const hotZone = root.group("hotZone");
	hotZone.unknown(["tokens", "maxToolResultTokens"]);

	const pages = root.group("pages");
	pages.unknown(["minTokens", "maxBytes", "dir", "retentionDays"]);

	const index = root.group("index");
	index.unknown(["budgetTokens", "maxAnchorChars", "maxPointerChars"]);

	const prewarm = root.group("prewarm");
	prewarm.unknown(["retries", "backoffMs", "waitMs"]);

	const compaction = root.group("compaction");
	compaction.unknown(["takeoverAuto", "takeoverManual", "maxSkips"]);

	const prompt = root.group("prompt");
	prompt.unknown([
		"pagesHeader",
		"pointer",
		"pageHeading",
		"taskLine",
		"archived",
	]);

	const log = root.group("log");
	log.unknown(["level"]);

	return {
		watermark: {
			tokens: watermark.integer("tokens", DEFAULTS.watermark.tokens, 1),
			reserveTokens: watermark.integer(
				"reserveTokens",
				DEFAULTS.watermark.reserveTokens,
				0,
			),
			enabled: watermark.boolean("enabled", DEFAULTS.watermark.enabled),
		},
		hotZone: {
			tokens: hotZone.integer("tokens", DEFAULTS.hotZone.tokens, 1),
			maxToolResultTokens: hotZone.integer(
				"maxToolResultTokens",
				DEFAULTS.hotZone.maxToolResultTokens,
				1,
			),
		},
		pages: {
			minTokens: pages.integer("minTokens", DEFAULTS.pages.minTokens, 1),
			maxBytes: pages.integer("maxBytes", DEFAULTS.pages.maxBytes, 1),
			dir: pages.text("dir", DEFAULTS.pages.dir),
			retentionDays: pages.integer(
				"retentionDays",
				DEFAULTS.pages.retentionDays,
				0,
			),
		},
		index: {
			budgetTokens: index.integer(
				"budgetTokens",
				DEFAULTS.index.budgetTokens,
				1,
			),
			maxAnchorChars: index.integer(
				"maxAnchorChars",
				DEFAULTS.index.maxAnchorChars,
				1,
			),
			maxPointerChars: index.integer(
				"maxPointerChars",
				DEFAULTS.index.maxPointerChars,
				1,
			),
		},
		prewarm: {
			retries: prewarm.integer("retries", DEFAULTS.prewarm.retries, 0),
			backoffMs: prewarm.integer("backoffMs", DEFAULTS.prewarm.backoffMs, 0),
			waitMs: prewarm.integer("waitMs", DEFAULTS.prewarm.waitMs, 0),
		},
		compaction: {
			takeoverAuto: compaction.boolean(
				"takeoverAuto",
				DEFAULTS.compaction.takeoverAuto,
			),
			takeoverManual: compaction.boolean(
				"takeoverManual",
				DEFAULTS.compaction.takeoverManual,
			),
			maxSkips: compaction.integer("maxSkips", DEFAULTS.compaction.maxSkips, 1),
		},
		prompt: {
			pagesHeader: prompt.text("pagesHeader", DEFAULTS.prompt.pagesHeader),
			pointer: prompt.template("pointer", DEFAULTS.prompt.pointer, [
				"{topic}",
				"{path}",
			]),
			pageHeading: prompt.template("pageHeading", DEFAULTS.prompt.pageHeading, [
				"{id}",
			]),
			taskLine: prompt.template("taskLine", DEFAULTS.prompt.taskLine, [
				"{task}",
			]),
			archived: prompt.template("archived", DEFAULTS.prompt.archived, [
				"{about}",
				"{path}",
			]),
		},
		log: {
			level: log.choice("level", LOG_LEVELS) ?? DEFAULTS.log.level,
		},
	};
}

/** 单个对象分组的字段读取：类型错、越界、未知字段与模板缺占位符都记进 faults。 */
class Reader {
	private readonly path: string;
	private readonly raw: Raw;
	private readonly faults: Fault[];

	constructor(path: string, raw: Raw, faults: Fault[]) {
		this.path = path;
		this.raw = raw;
		this.faults = faults;
	}

	unknown(accepted: readonly string[]): void {
		const allowed = new Set(accepted);
		for (const key of Object.keys(this.raw)) {
			if (!allowed.has(key)) this.report(key, "unknown field");
		}
	}

	group(key: string): Reader {
		const value = this.raw[key];
		if (value === undefined) return new Reader(this.at(key), {}, this.faults);
		if (!isRecord(value)) {
			this.report(key, `expected an object, got ${describe(value)}`);
			return new Reader(this.at(key), {}, this.faults);
		}
		return new Reader(this.at(key), value, this.faults);
	}

	integer(key: string, fallback: number, min: number): number {
		const value = this.raw[key];
		if (value === undefined) return fallback;
		if (typeof value !== "number" || !Number.isInteger(value)) {
			this.report(key, "expected an integer");
			return fallback;
		}
		if (value < min) {
			this.report(
				key,
				min === 0
					? "expected a non-negative integer"
					: `expected an integer >= ${min}`,
			);
			return fallback;
		}
		return value;
	}

	boolean(key: string, fallback: boolean): boolean {
		const value = this.raw[key];
		if (value === undefined) return fallback;
		if (typeof value !== "boolean") {
			this.report(key, "expected a boolean");
			return fallback;
		}
		return value;
	}

	text(key: string, fallback: string): string {
		const value = this.raw[key];
		if (value === undefined) return fallback;
		if (typeof value !== "string") {
			this.report(key, "expected a string");
			return fallback;
		}
		return value;
	}

	choice<T extends string>(key: string, allowed: readonly T[]): T | undefined {
		const value = this.raw[key];
		if (value === undefined) return undefined;
		if (
			typeof value === "string" &&
			(allowed as readonly string[]).includes(value)
		) {
			return value as T;
		}
		this.report(key, `expected ${listed(allowed)}`);
		return undefined;
	}

	template(
		key: string,
		fallback: string,
		placeholders: readonly string[],
	): string {
		const value = this.text(key, fallback);
		for (const placeholder of placeholders) {
			if (!value.includes(placeholder)) {
				this.report(key, `must contain ${placeholder}`);
			}
		}
		return value;
	}

	private at(key: string): string {
		return this.path === "" ? key : `${this.path}.${key}`;
	}

	private report(key: string, message: string): void {
		this.faults.push({ path: this.at(key), message });
	}
}

function listed(values: readonly string[]): string {
	const quoted = values.map((value) => JSON.stringify(value));
	if (quoted.length <= 1) return quoted[0] ?? "";
	return `${quoted.slice(0, -1).join(", ")} or ${quoted.at(-1)}`;
}

function isRecord(value: unknown): value is Raw {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	return typeof value;
}
