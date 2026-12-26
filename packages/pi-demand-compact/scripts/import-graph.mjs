export const edges = {
	".": ["extension"],
	config: [],
	plan: ["config"],
	directory: [],
	pages: ["config"],
	prewarm: ["config", "directory", "pages"],
	extension: ["config", "directory", "pages", "plan", "prewarm"],
};

export const singleImport = [
	{
		specifier: /^@earendil-works\/pi-coding-agent$/,
		only: ["src/extension/", "src/prewarm/types.ts"],
		typeOnlyIn: ["src/prewarm/types.ts"],
	},
	{ specifier: /^node:fs$/, only: ["src/config/load.ts"] },
	{ specifier: /^node:fs\/promises$/, only: ["src/pages/"] },
	{ specifier: /^node:os$/, only: ["src/config/paths.ts"] },
	{ specifier: /^node:path$/, only: ["src/config/paths.ts", "src/pages/"] },
];
