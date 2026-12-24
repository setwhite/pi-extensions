export type LogLevel = "silent" | "warn" | "debug";

export type Config = {
	watermark: { tokens: number; reserveTokens: number; enabled: boolean };
	hotZone: { tokens: number };
	tools: {
		enabled: boolean;
		maxOutputTokens: number;
		maxInputTokens: number;
		excludeTools: string[];
	};
	pages: {
		minTokens: number;
		maxTokens: number;
		maxBytes: number;
		maxLines: number;
		splitByUserTurn: boolean;
		stripThinking: boolean;
		dir: string;
		retentionDays: number;
	};
	index: {
		recentUserTokens: number;
		recentUserTotalTokens: number;
		memoryTokens: number;
		budgetTokens: number;
		maxAnchorChars: number;
		maxPointerChars: number;
	};
	prewarm: {
		waitMs: number;
	};
	compaction: {
		takeoverAuto: boolean;
		takeoverManual: boolean;
		reopenAutoOnManual: boolean;
	};
	prompt: {
		prewarm: string;
		memory: string;
		pagesHeader: string;
		pointer: string;
		pageHeading: string;
		taskLine: string;
		archived: string;
		toolInputArchived: string;
	};
	ui: { notices: boolean };
	log: { level: LogLevel };
};

export type LoadOptions = {
	configPath?: string;
	env?: NodeJS.ProcessEnv;
};

export type Raw = Record<string, unknown>;

export type Fault = { path: string; message: string };
