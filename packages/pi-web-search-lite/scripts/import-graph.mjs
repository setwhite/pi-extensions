/** 允许的跨模块边：模块 -> 它可以直接 import 的模块（同模块内部不查）。 */
export const edges = {
	".": ["extension"],
	config: [],
	extension: ["config", "tools"],
	ssrf: [],
	http: ["ssrf"],
	providers: ["config", "http"],
	extractors: ["config", "http"],
	handlers: ["config"],
	tools: ["config", "http", "ssrf", "providers", "extractors", "handlers"],
};

/** 只允许出现在指定位置的依赖；typeOnlyIn 里的文件必须写成 `import type`。 */
export const singleImport = [
	{ specifier: /^node:child_process$/, only: ["src/handlers/github/"] },
	{
		specifier: /^@earendil-works\/pi-coding-agent$/,
		only: ["src/index.ts", "src/extension/", "src/tools/result.ts"],
		typeOnlyIn: ["src/index.ts"],
	},
	{ specifier: /^@earendil-works\/pi-tui$/, only: ["src/tools/render.ts"] },
];
