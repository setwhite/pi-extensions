import type { Config } from "./types.ts";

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

export const LOG_LEVELS = ["silent", "warn", "debug"] as const;
