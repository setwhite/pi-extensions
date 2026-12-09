/** docs/ARCHITECTURE.md「依赖方向」与「放置规则」的机读版。 */

export const root = "src";
export const moduleStyle = "dir";
export const requireListed = true;
export const title = "import 图违反 docs/ARCHITECTURE.md「模块」一节：";

export const edges = {
	".": ["extension", "preview"],
	component: ["config", "preview", "schema", "state", "view"],
	config: [],
	extension: ["component", "config", "preview", "schema", "state", "view"],
	preview: [],
	schema: [],
	state: ["schema"],
	view: ["schema", "state"],
};

export const singleImport = [
	{
		specifier: /^@earendil-works\/pi-coding-agent$/,
		only: ["src/index.ts", "src/component/", "src/extension/", "src/preview/"],
		typeOnlyIn: ["src/index.ts", "src/component/", "src/extension/"],
	},
	{
		specifier: /^@earendil-works\/pi-tui$/,
		only: ["src/component/", "src/extension/", "src/preview/"],
	},
	{ specifier: /^typebox$/, only: ["src/extension/"] },
	{ specifier: /^node:/, only: ["src/config/"] },
	// 本地类型边：只借形状，不借实现。
	{
		specifier: /^\.\.\/schema\/index\.ts$/,
		typeOnlyIn: ["src/component/", "src/state/", "src/view/"],
	},
	{ specifier: /^\.\.\/state\/index\.ts$/, typeOnlyIn: ["src/view/"] },
];
