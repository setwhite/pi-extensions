import { execFile } from "node:child_process";
import type { CommandCall, CommandResult } from "./types.ts";

/** 真实子进程边界：非 0 退出转成结果，只有找不到可执行文件才 reject（code: ENOENT）。 */
export function execCommand(call: CommandCall): Promise<CommandResult> {
	return new Promise((resolve, reject) => {
		execFile(
			call.command,
			call.args,
			{ cwd: call.cwd },
			(error, stdout, stderr) => {
				if (error === null) {
					resolve({ code: 0, stdout, stderr });
					return;
				}
				const code = (error as { code?: unknown }).code;
				if (typeof code === "number") {
					resolve({ code, stdout, stderr });
					return;
				}
				reject(error);
			},
		);
	});
}
