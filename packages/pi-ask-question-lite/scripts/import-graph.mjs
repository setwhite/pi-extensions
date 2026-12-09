/** docs/ARCHITECTURE.md「依赖方向」与「放置规则」的机读版。 */

export const root = "src";
export const moduleStyle = "dir";
export const requireListed = true;
export const title = "import 图违反 docs/ARCHITECTURE.md「模块」一节：";

export const edges = {
	".": ["config", "schema", "state", "view"],
	config: [],
	schema: [],
	state: ["schema"],
	view: ["schema", "state"],
};

export const singleImport = [
	{ specifier: /^@earendil-works\/pi-coding-agent$/, only: ["src/index.ts"] },
	{ specifier: /^@earendil-works\/pi-tui$/, only: ["src/index.ts"] },
	{ specifier: /^typebox$/, only: ["src/index.ts"] },
	{ specifier: /^node:/, only: ["src/config/", "src/index.ts"] },
	// 本地类型边：只借形状，不借实现。
	{
		specifier: /^\.\.\/schema\/index\.ts$/,
		typeOnlyIn: ["src/state/", "src/view/"],
	},
	{ specifier: /^\.\.\/state\/index\.ts$/, typeOnlyIn: ["src/view/"] },
];
