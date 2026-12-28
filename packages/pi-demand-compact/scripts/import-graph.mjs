export const edges = {
	".": ["extension"],
	config: [],
	archive: [],
	extension: ["archive", "config"],
};

export const singleImport = [
	{
		specifier: /^@earendil-works\/pi-coding-agent$/,
		only: ["src/extension/", "src/archive/render.ts"],
		typeOnlyIn: ["src/archive/render.ts"],
	},
	{ specifier: /^node:fs$/, only: ["src/config/load.ts"] },
	{ specifier: /^node:fs\/promises$/, only: ["src/archive/"] },
	{ specifier: /^node:os$/, only: ["src/config/paths.ts"] },
	{ specifier: /^node:path$/, only: ["src/config/paths.ts", "src/archive/"] },
];
