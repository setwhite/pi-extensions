import type { Config } from "./types.ts";

export const PAGE_READ_MAX_BYTES = 48 * 1024;
export const PAGE_READ_MAX_LINES = 1_900;

export const DEFAULTS: Config = {
	watermark: { tokens: 131_072, reserveTokens: 16_384, enabled: true },
	hotZone: { tokens: 16_384 },
	tools: {
		enabled: true,
		maxOutputTokens: 4_096,
		maxInputTokens: 4_096,
		excludeTools: [],
	},
	pages: {
		minTokens: 4_096,
		maxTokens: 16_384,
		maxBytes: PAGE_READ_MAX_BYTES,
		maxLines: PAGE_READ_MAX_LINES,
		splitByUserTurn: true,
		stripThinking: true,
		dir: "",
		retentionDays: 0,
	},
	index: {
		recentUserTokens: 1_024,
		recentUserTotalTokens: 4_096,
		memoryTokens: 1_024,
		budgetTokens: 8_192,
		maxAnchorChars: 40,
		maxPointerChars: 60,
	},
	prewarm: {
		waitMs: 30_000,
	},
	compaction: {
		takeoverAuto: true,
		takeoverManual: true,
		reopenAutoOnManual: true,
	},
	prompt: {
		prewarm:
			"Use bounds to locate evidence. Name the subject and key decision, result or blocker.",
		memory:
			"Keep relevant findings from the full conversation. Newer messages take precedence. Separate plans from results.",
		pagesHeader:
			"## Pages\nOnly if evidence is missing: check current source for code, or search the relevant page and read just the matching lines.",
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
