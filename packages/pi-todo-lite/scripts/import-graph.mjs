/** docs/ARCHITECTURE.md「依赖方向」与「放置规则」的机读版。 */

export const root = "src";
export const moduleStyle = "dir";
export const requireListed = true;
export const title = "import 图违反 docs/ARCHITECTURE.md「模块」一节：";

export const edges = {
	".": ["command", "extension"],
	command: ["config", "plan", "view"],
	config: [],
	extension: ["command", "config", "overlay", "plan", "tool"],
	overlay: ["config", "plan", "view"],
	plan: [],
	tool: ["config", "plan", "view"],
	view: ["plan"],
};

export const singleImport = [
	{
		specifier: /^@earendil-works\/pi-coding-agent$/,
		only: [
			"src/index.ts",
			"src/command/",
			"src/extension/",
			"src/overlay/",
			"src/tool/",
		],
		typeOnlyIn: [
			"src/index.ts",
			"src/command/",
			"src/extension/",
			"src/overlay/",
			"src/tool/",
		],
	},
	// pi-tui 的取值只在 overlay；extension 只借 KeyId 类型。
	{
		specifier: /^@earendil-works\/pi-tui$/,
		only: ["src/overlay/", "src/command/", "src/extension/index.ts"],
		typeOnlyIn: ["src/command/", "src/extension/index.ts"],
	},
	{ specifier: /^typebox$/, only: ["src/tool/"] },
	{ specifier: /^node:/, only: ["src/config/", "src/command/"] },
	// 引用 plan 的方向由 edges 判，这里只钉 view 拿的是类型不是实现。
	{
		specifier: /^\.\.\/plan\/index\.ts$/,
		typeOnlyIn: ["src/view/table.ts", "src/view/markdown.ts"],
	},
];
