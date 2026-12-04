import type {
	ChildCommand,
	ChildLaunch,
	ChildLaunchInput,
} from "pi-herdr-subagents-lite/run";

/**
 * 与 extension/pi-child.ts 同契约：CLI 不 import pi 薄壳，argv / env / kind 在这里拼一次。
 * 默认剔除 ask，防止子 pane 里弹表单打断人类。
 */
export function createCliChild(kind = "pi"): ChildLaunch {
	return {
		command(input: ChildLaunchInput): ChildCommand {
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
			return {
				kind,
				args,
				env: {
					PI_SUBAGENT_DEPTH: "1",
					PI_SUBAGENT_ID: input.id,
					PI_SUBAGENT_RUN_DIR: input.runDir,
				},
			};
		},
	};
}
