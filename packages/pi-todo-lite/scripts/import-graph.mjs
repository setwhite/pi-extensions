/** docs/ARCHITECTURE.md「依赖方向」与「放置规则」的机读版。 */

export const root = "src";
export const moduleStyle = "dir";
export const requireListed = true;
export const title = "import 图违反 docs/ARCHITECTURE.md「模块」一节：";

export const edges = {
	".": ["config", "plan", "view"],
	config: [],
	plan: [],
	view: ["plan"],
};

export const singleImport = [
	{
		specifier: /^@earendil-works\/pi-coding-agent$/,
		only: ["src/index.ts"],
		typeOnlyIn: ["src/index.ts"],
	},
	// 本包只从 pi-tui 取纯函数（显示宽度），取值 import 也只在入口。
	{ specifier: /^@earendil-works\/pi-tui$/, only: ["src/index.ts"] },
	{ specifier: /^typebox$/, only: ["src/index.ts"] },
	{ specifier: /^node:/, only: ["src/config/", "src/index.ts"] },
	// 引用 plan 的方向由 edges 判，这里只钉 view 拿的是类型不是实现。
	{
		specifier: /^\.\.\/plan\/index\.ts$/,
		typeOnlyIn: ["src/view/table.ts", "src/view/markdown.ts"],
	},
];
