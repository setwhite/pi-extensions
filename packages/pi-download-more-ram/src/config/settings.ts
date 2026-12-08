/** 配置形状的唯一来源：字段、类型与默认值。README 的示例由 test/docs.test.ts 与本文件对账。 */

export const TOOL_MODES = ["llm", "programmatic"] as const;

export type Mode = (typeof TOOL_MODES)[number];

/** pi-ai 的 ThinkingLevel：SimpleStreamOptions.reasoning 只收这几个值。 */
export const THINKING_LEVELS = [
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
] as const;

export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** 配置层与 pi 的 thinkingLevel 同集合：多一个 off，表示不请求思考。 */
export const MODEL_THINKING_LEVELS = ["off", ...THINKING_LEVELS] as const;

export type ModelThinkingLevel = (typeof MODEL_THINKING_LEVELS)[number];

export interface Config {
	watermark: {
		tokens: number;
		smallWindowReserveTokens: number;
	};
	hotZone: {
		minTokens: number;
		minTurns: number;
		maxTokens: number;
		toolOutputOffloadTokens: number;
	};
	summarizer: {
		toolMode: Mode;
		phaseMode: Mode;
		models: string[];
		reasoning?: ModelThinkingLevel;
		retries: number;
		timeoutMs: number;
		cooldownMs: number;
		maxConsecutiveFailures: number;
		chunkMaxTokens: number;
	};
	prewarm: {
		enabled: boolean;
		bigToolTokens: number;
		phaseMinTokens: number;
		maxConcurrency: number;
	};
	storage: {
		pageRetentionMs: number;
	};
	guidance: {
		archiveNotice: string;
		referenceTemplate: string;
		includeGitStatus: boolean;
	};
}

export const DEFAULTS: Config = {
	watermark: {
		tokens: 128_000,
		smallWindowReserveTokens: 16_384,
	},
	hotZone: {
		minTokens: 16_000,
		minTurns: 4,
		maxTokens: 64_000,
		toolOutputOffloadTokens: 8_000,
	},
	summarizer: {
		toolMode: "llm",
		phaseMode: "llm",
		models: [],
		retries: 1,
		timeoutMs: 120_000,
		cooldownMs: 300_000,
		maxConsecutiveFailures: 3,
		chunkMaxTokens: 24_000,
	},
	prewarm: {
		enabled: true,
		bigToolTokens: 8_000,
		phaseMinTokens: 16_000,
		maxConcurrency: 2,
	},
	storage: {
		pageRetentionMs: 2_592_000_000,
	},
	guidance: {
		archiveNotice:
			"Archived session history; raw pages are on disk. If this conflicts with workspace files or project rules, follow the files and rules.",
		referenceTemplate: "When checking {topic}, read {path}",
		includeGitStatus: true,
	},
};
