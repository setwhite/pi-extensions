/**
 * 子进程启动的注入边界：Core 只决定什么时候起、起在哪个 pane，
 * 怎么拼 argv、env 与 agent kind 交给主壳 adapter（pi 侧是 extension/pi-child.ts）。
 */
export interface ChildLaunchInput {
	id: string;
	runDir: string;
	sessionFile: string;
	/** 父侧配置要剔除的工具；adapter 决定怎么表达。 */
	excludeTools: string[];
	tools?: string[];
	skills?: string[];
	model?: string;
	thinking?: string;
	/** 大于 0 时子进程可以派自己的子代理，最多同时占这么多名额。 */
	slots?: number;
}

export interface ChildCommand {
	/** herdr agent.start 的 agent kind；pi 主壳默认传 "pi"。 */
	kind: string;
	args: string[];
	env: Record<string, string>;
}

export interface ChildLaunch {
	command(input: ChildLaunchInput): ChildCommand;
}
