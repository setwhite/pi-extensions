import type { Config } from "./types.ts";

export const DEFAULTS: Config = {
	tools: { ask: { name: "ask" } },
	limits: { maxQuestions: 4, maxOptions: 6 },
	ui: {
		maxHeightRatio: 0.45,
		bell: true,
		showHints: true,
		preview: { minSideBySideWidth: 100 },
	},
	keys: { annotate: "e", submitEarly: "ctrl+enter", collapse: "ctrl+]" },
	guidance: {
		description: "Show a question form in the interactive terminal.",
		promptSnippet: "",
		promptGuidelines: [
			"tool-name: Check code, docs, or tools first. Ask only when intent or trade-offs are unclear.",
			"tool-name: Ask independent questions together. Defer follow-ups.",
			"tool-name: Put the recommended option first.",
			"tool-name: Use `preview` when options differ in behavior.",
		],
	},
};

export const MIN_HEIGHT_RATIO = 0.2;
export const MAX_HEIGHT_RATIO = 0.8;
export const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
