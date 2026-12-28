import type { Config } from "./types.ts";

export const DEFAULTS: Config = {
	watermark: {
		enabled: true,
		threshold: 131_072,
		reserveTokens: 16_384,
		models: {},
	},
	archive: {
		dir: "",
		stripThinking: true,
		retentionDays: 30,
	},
	retain: {
		userTokens: 1_024,
		userTotalTokens: 4_096,
	},
	compaction: {
		takeoverAuto: true,
		takeoverCompact: true,
	},
	ui: { notices: true },
};
