/**
 * 三层边界：
 * - Core：config / herdr / protocol / run / fleet，宿主无关；
 * - pi 薄壳：tool / view / extension；
 * - 子侧协议：child，只允许依赖 protocol，以及 config 的类型。
 * 允许的跨模块边：模块 -> 它可以直接 import 的模块（同模块内部不查）。
 */
export const edges = {
	".": ["child", "extension"],
	child: ["config", "protocol"],
	config: [],
	herdr: [],
	protocol: [],
	run: ["herdr", "protocol"],
	// fleet 只经 run 的公开出口驱动单个子进程，不碰 herdr。
	fleet: ["protocol", "run"],
	view: ["fleet"],
	tool: ["config", "fleet", "protocol", "run"],
	extension: ["config", "fleet", "herdr", "protocol", "run", "tool", "view"],
};

/** 只允许出现在指定位置的依赖；typeOnlyIn 里的文件必须写成 `import type`。 */
export const singleImport = [
	{
		specifier: /^@earendil-works\/pi-coding-agent$/,
		only: [
			"src/index.ts",
			"src/extension/index.ts",
			"src/tool/index.ts",
			"src/child/index.ts",
			"src/child/tool.ts",
		],
		typeOnlyIn: ["src/index.ts", "src/tool/", "src/child/"],
	},
	{
		specifier: /^typebox$/,
		only: ["src/tool/schema.ts", "src/tool/output.ts", "src/child/tool.ts"],
	},
	{ specifier: /^node:net$/, only: ["src/herdr/socket.ts"] },
	{ specifier: /^node:fs$/, only: ["src/config/index.ts"] },
	{
		specifier: /^node:fs\/promises$/,
		only: [
			"src/config/index.ts",
			"src/protocol/atomic.ts",
			"src/protocol/child-result.ts",
			"src/protocol/fleet.ts",
			"src/protocol/meta.ts",
			"src/protocol/outbox.ts",
			"src/protocol/paths.ts",
			"src/protocol/result.ts",
			"src/protocol/text.ts",
			"src/run/prune.ts",
			"src/run/worktree.ts",
		],
	},
	{ specifier: /^node:child_process$/, only: ["src/run/worktree.ts"] },
	{
		specifier: /^node:path$/,
		only: ["src/config/", "src/protocol/", "src/run/"],
	},
	{
		specifier: /^node:os$/,
		only: ["src/run/task.ts"],
	},
	// 子侧只拿 config 的类型：运行期读配置会把 Core 拖进子进程。
	{ specifier: /^src\/config\//, typeOnlyIn: ["src/child/"] },
];
