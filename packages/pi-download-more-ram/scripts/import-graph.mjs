/** docs/ARCHITECTURE.md「依赖方向」与「模块」两节的机读版。 */

export const root = "src";
export const moduleStyle = "dir";
export const requireListed = true;
export const title = "import 图违反 docs/ARCHITECTURE.md「模块」一节：";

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
	},
	{ specifier: /^node:fs$/, only: ["src/config/load.ts"] },
	{ specifier: /^node:fs\/promises$/, only: ["src/pages/"] },
	{ specifier: /^node:os$/, only: ["src/config/paths.ts"] },
	{ specifier: /^node:path$/, only: ["src/config/paths.ts", "src/pages/"] },
];
