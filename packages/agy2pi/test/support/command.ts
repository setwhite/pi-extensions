import type {
	CommandCall,
	CommandResult,
	RunCommand,
} from "../../src/cli/types.ts";

/** 外部命令替身：记录每次调用，返回预设结果，默认退出 0。 */
export interface CommandFake {
	calls: CommandCall[];
	runCommand: RunCommand;
}

export function commandFake(result: Partial<CommandResult> = {}): CommandFake {
	const calls: CommandCall[] = [];
	return {
		calls,
		async runCommand(call) {
			calls.push(call);
			return { code: 0, stdout: "", stderr: "", ...result };
		},
	};
}
