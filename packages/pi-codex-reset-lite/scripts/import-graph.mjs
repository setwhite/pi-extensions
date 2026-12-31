export const edges = {
	".": ["extension"],
	extension: ["news", "source", "view"],
	news: [],
	source: ["news"],
	view: ["news", "source"],
};

export const singleImport = [
	{
		specifier: /^@earendil-works\/pi-coding-agent$/,
		only: ["src/extension/"],
	},
	{ specifier: /^node:fs\/promises$/, only: ["src/source/cache.ts"] },
	{ specifier: /^node:path$/, only: ["src/source/cache.ts", "src/extension/"] },
	// view 只读检查结果的类型，不触发网络和磁盘。
	{ specifier: /^src\/source\/index\.ts$/, typeOnlyIn: ["src/view/"] },
];
