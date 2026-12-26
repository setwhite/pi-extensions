/** 允许的跨模块边：模块 -> 它可以直接 import 的模块（同模块内部不查）。 */
export const edges = {
	".": ["extension"],
	commands: ["bridge", "policy"],
	extension: ["bridge", "commands", "config", "policy", "tools"],
	bridge: ["protocol"],
	policy: ["config"],
	tools: ["bridge", "config", "format", "fs", "policy", "protocol"],
	config: [],
	protocol: [],
	format: [],
	fs: [],
};

/** 只允许出现在指定位置的依赖；typeOnlyIn 里的文件必须写成 `import type`。 */
export const singleImport = [
	{
		specifier: /^@earendil-works\/pi-coding-agent$/,
		only: ["src/index.ts", "src/extension/", "src/tools/result.ts"],
		typeOnlyIn: ["src/index.ts"],
	},
	{ specifier: /^node:(http|net)$/, only: ["src/bridge/"] },
	{ specifier: /^node:fs(\/|$)/, only: ["src/config/", "src/fs/"] },
];
