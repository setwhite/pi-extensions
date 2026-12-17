import type { SessionTarget } from "../tools/exec/index.ts";

/** 会话 target 的持有者。执行器写，命令读。 */
export function createTargetHolder(): SessionTarget {
	let id: number | undefined;
	return {
		get: () => id,
		set: (next: number) => {
			id = next;
		},
		clear: () => {
			id = undefined;
		},
	};
}
