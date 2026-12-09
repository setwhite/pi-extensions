/** docs/ARCHITECTURE.md「依赖方向」与「模块」两节的机读版。 */

export const root = "src";
export const moduleStyle = "file";
export const flat = true;
export const requireListed = true;
export const title = "import 图违反 docs/ARCHITECTURE.md「模块」一节：";

export const edges = {
	config: [],
	pages: ["config"],
	directory: ["config"],
	plan: ["config", "pages", "directory"],
	prewarm: ["config", "pages", "directory"],
	index: ["config", "pages", "directory", "plan", "prewarm"],
};

export const singleImport = [
	{
		specifier: /^@earendil-works\/pi-coding-agent$/,
		only: ["src/index.ts", "src/prewarm.ts"],
	},
	{ specifier: /^node:fs$/, only: ["src/config.ts"] },
	{ specifier: /^node:fs\/promises$/, only: ["src/pages.ts"] },
	{ specifier: /^node:os$/, only: ["src/config.ts"] },
	{ specifier: /^node:path$/, only: ["src/config.ts", "src/pages.ts"] },
];
