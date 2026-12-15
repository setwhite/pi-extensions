import type { Config } from "./types.ts";

export const DEFAULTS: Config = {
	watermark: { tokens: 131_072, reserveTokens: 16_384, enabled: true },
	hotZone: { tokens: 16_384, maxToolResultTokens: 4_096 },
	tools: {
		enabled: true,
		maxOutputTokens: 4_096,
		maxInputTokens: 4_096,
		hotZoneTokens: 16_384,
		minSavingsTokens: 65_536,
		targetTokens: 65_536,
		minSavingsRatio: 0,
		targetRatio: 0,
		editInputs: true,
		excludeTools: [],
	},
	pages: {
		minTokens: 4_096,
		maxTokens: 16_384,
		maxBytes: 49_152,
		maxLines: 1_900,
		splitByUserTurn: true,
		stripThinking: true,
		dir: "",
		retentionDays: 0,
	},
	index: {
		memoryTokens: 1_024,
		carryConstraints: true,
		budgetTokens: 8_192,
		maxAnchorChars: 40,
		maxPointerChars: 60,
	},
	prewarm: {
		leadTokens: 32_768,
		retries: 3,
		backoffMs: 2_000,
		waitMs: 180_000,
	},
	compaction: { takeoverAuto: true, takeoverManual: true, maxSkips: 3 },
	prompt: {
		prewarm:
			"Use bounds to locate each item. Report only what it shows.\nName the subject and key findings. Focus on decisions, failures, measurements and blockers.",
		memory:
			"Use the full conversation. Newer messages take precedence. Keep plans separate from results.",
		pagesHeader: "## Pages\nRead original history on demand.",
		pointer: "`{path}` {topic}",
		pageHeading: "# {id}",
		taskLine: "task: {task}",
		archived: "When checking {about}, read `{path}`",
		toolInputArchived: "When checking {about}, read `{path}`",
	},
	ui: { notices: true },
	log: { level: "warn" },
};

export const LOG_LEVELS = ["silent", "warn", "debug"] as const;
