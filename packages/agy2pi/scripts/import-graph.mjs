/** docs/ARCHITECTURE.md 的可执行版本：包外白名单 + 模块边。 */

export const root = "src";
export const moduleStyle = "dir";
export const requireListed = true;
export const exportFrom = true;
export const dynamicImport = true;
export const title = "Import graph violates docs/ARCHITECTURE.md:";

/** CLI 是一个整体：bin 只做进程边界，所有实现同属 cli 模块。 */
export const edges = {
	bin: ["cli"],
	cli: ["cli"],
};

/** 包外只认 Core 的窄出口与 node 内置模块。 */
export const singleImport = [
	{
		specifier: /^pi-herdr-subagents-lite$/,
		only: ["never"],
	},
	{
		specifier: /^pi-herdr-subagents-lite\/(?!config$|herdr$|protocol$|run$)/,
		only: ["never"],
	},
	{
		specifier: /^@earendil-works\/pi-coding-agent$/,
		only: ["never"],
	},
	{
		specifier: /^typebox$/,
		only: ["never"],
	},
];
