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
		memoryTokens: number;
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

export type LoadOptions = {
	configPath?: string;
	env?: NodeJS.ProcessEnv;
};

export type Raw = Record<string, unknown>;

export type Fault = { path: string; message: string };
