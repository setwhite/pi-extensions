/** docs/ARCHITECTURE.md 第 3 节「依赖方向」的机读版：边表 + 单一出口。 */

export const root = "src";
export const moduleStyle = "dir";
export const requireListed = true;
export const exportFrom = true;
export const dynamicImport = true;
export const title = "import 图违反 docs/ARCHITECTURE.md 第 3 节：";

/** 五个切片加一个入口。同一模块内部的 import 不查，跨模块只能沿这里列出的边。 */
export const edges = {
	".": ["extension"],
	config: [],
	"cold-page": ["config"],
	summary: ["config"],
	compaction: ["config", "cold-page", "summary"],
	extension: ["config", "cold-page", "summary", "compaction"],
};

/** 只允许出现在指定位置的依赖。表里没有的依赖由 test/boundary.test.ts 的 ALLOWED_IMPORTS 兜住。 */
export const singleImport = [
	{ specifier: /^@earendil-works\/pi-coding-agent$/, only: ["src/extension/"] },
	{ specifier: /^node:fs$/, only: ["src/config/"] },
	{ specifier: /^node:fs\/promises$/, only: ["src/cold-page/"] },
	{ specifier: /^node:path$/, only: ["src/config/", "src/cold-page/"] },
	{ specifier: /^node:child_process$/, only: ["src/extension/"] },
	{
		specifier:
			/\.\.\/(config|cold-page|summary|compaction|extension)\/(?!index\.ts)[a-z-]+\.ts$/,
		only: [],
	},
];
