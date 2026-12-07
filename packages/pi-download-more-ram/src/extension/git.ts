import { execFile } from "node:child_process";

/**
 * 只读快照：`git status --short`。非 git 仓库、git 缺失、超时都静默返回 undefined，
 * 压缩不因为没有快照而失败。
 */
export function gitStatus(cwd: string): Promise<string | undefined> {
	return new Promise((resolve) => {
		execFile(
			"git",
			["status", "--short"],
			{ cwd, windowsHide: true, timeout: 5_000 },
			(error, stdout) => {
				resolve(error === null ? stdout : undefined);
			},
		);
	});
}
