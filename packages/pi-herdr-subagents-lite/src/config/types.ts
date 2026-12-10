export const SHUTDOWN_REASONS = [
	"new",
	"resume",
	"fork",
	"quit",
	"reload",
] as const;
export type ShutdownReason = (typeof SHUTDOWN_REASONS)[number];

export const CONFIG_KEYS = [
	"enabled",
	"toolName",
	"excludeTools",
	"maxConcurrent",
	"summaryMaxChars",
	"aggregateWindowMs",
	"interruptGraceMs",
	"stallWarnMs",
	"closeChildrenOn",
	"runRetentionMs",
	"guidance",
] as const;

/** 一个工具面的默认文案覆盖；缺省字段回退内置文案。 */
export interface GuidanceFace {
	description?: string;
	promptSnippet?: string;
	promptGuidelines?: string[];
}

/** 键是固定工具 id，不随 toolName 改名。 */
export interface Guidance {
	subagent?: GuidanceFace & { spawnNote?: string };
	request_input?: GuidanceFace;
}

export interface Config {
	enabled: boolean;
	toolName: string;
	excludeTools: string[];
	maxConcurrent: number;
	summaryMaxChars: number;
	aggregateWindowMs: number;
	interruptGraceMs: number;
	stallWarnMs: number;
	closeChildrenOn: ShutdownReason[];
	runRetentionMs: number;
	guidance: Guidance;
}
