import type { GuidanceFace } from "../config/index.ts";
import type {
	ChildCommand,
	ChildLaunch,
	ChildLaunchInput,
} from "../run/index.ts";

export interface PiChildOptions {
	/** herdr agent.start 的 agent kind；pi 主壳默认传 "pi"。 */
	kind?: string;
	/** 子侧提示词覆盖；配置只读一次，Core 只搬 argv / env。 */
	guidance?: GuidanceFace;
}

/** 子代理的 pi 启动参数。默认剔除 ask，防止子 pane 里弹表单打断人类。 */
export function piChildArgs(input: ChildLaunchInput): string[] {
	const args = ["--session", input.sessionFile];
	if (input.model !== undefined) {
		args.push("--model", input.model);
	}
	if (input.thinking !== undefined) {
		args.push("--thinking", input.thinking);
	}
	if (input.tools !== undefined) {
		args.push("--tools", input.tools.join(","));
	}
	if (input.excludeTools.length > 0) {
		args.push("--exclude-tools", input.excludeTools.join(","));
	}
	for (const skill of input.skills ?? []) {
		args.push("--skill", skill);
	}
	return args;
}

/** 子代理身份只走进程环境：主子判定不看 TTY、不看进程名。 */
export function piChildEnv(
	input: ChildLaunchInput,
	guidance?: GuidanceFace,
): Record<string, string> {
	const env: Record<string, string> = {
		PI_SUBAGENT_DEPTH: "1",
		PI_SUBAGENT_ID: input.id,
		PI_SUBAGENT_RUN_DIR: input.runDir,
	};
	const encoded = guidance === undefined ? "{}" : JSON.stringify(guidance);
	if (encoded !== "{}") {
		env.PI_SUBAGENT_GUIDANCE = encoded;
	}
	return env;
}

/** pi 主壳的子进程启动 adapter：argv / env / agent kind 只在这一处拼。 */
export function createPiChild(options: PiChildOptions = {}): ChildLaunch {
	const kind = options.kind ?? "pi";
	return {
		command(input): ChildCommand {
			return {
				kind,
				args: piChildArgs(input),
				env: piChildEnv(input, options.guidance),
			};
		},
	};
}
