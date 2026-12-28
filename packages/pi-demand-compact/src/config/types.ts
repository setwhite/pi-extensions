export type WatermarkThreshold = number | string;

export type ModelWatermark = {
	threshold?: WatermarkThreshold;
	reserveTokens?: number;
};

export type Config = {
	watermark: {
		enabled: boolean;
		threshold: WatermarkThreshold;
		reserveTokens: number;
		models: Record<string, ModelWatermark>;
	};
	archive: {
		dir: string;
		stripThinking: boolean;
		retentionDays: number;
	};
	retain: {
		userTokens: number;
		userTotalTokens: number;
	};
	compaction: {
		takeoverAuto: boolean;
		takeoverCompact: boolean;
	};
	ui: { notices: boolean };
};

export type LoadOptions = {
	configPath?: string;
	env?: NodeJS.ProcessEnv;
};

export type Raw = Record<string, unknown>;

export type Fault = { path: string; message: string };
