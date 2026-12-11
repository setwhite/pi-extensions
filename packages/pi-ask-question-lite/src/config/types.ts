export type Config = {
	tools: { ask: { name: string } };
	limits: { maxQuestions: number; maxOptions: number };
	ui: {
		maxHeightRatio: number;
		bell: boolean;
		showHints: boolean;
		preview: { minSideBySideWidth: number };
	};
	keys: { annotate: string; submitEarly: string; collapse: string };
	guidance: {
		description: string;
		promptSnippet: string;
		promptGuidelines: string[];
	};
};

export type LoadOptions =
	| { agentDir: string; configPath?: undefined }
	| { configPath: string; agentDir?: string };
