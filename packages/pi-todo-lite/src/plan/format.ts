import type { Status, Task } from "./types.ts";

const GLYPHS: Record<Status, string> = {
	pending: "[ ]",
	in_progress: "[-]",
	completed: "[x]",
};

export function formatTasks(tasks: readonly Task[]): string {
	return [
		progressLine(tasks),
		...tasks.map((task) => `${GLYPHS[task.status]} ${task.content}`),
	].join("\n");
}

/** `formatTasks` 的输出是否为一张全部完成的表。 */
export function isFinished(text: string): boolean {
	return /^Todo (\d+)\/\1(?:\n|$)/.test(text);
}

function progressLine(tasks: readonly Task[]): string {
	const done = tasks.filter((task) => task.status === "completed").length;
	const doing = tasks.filter((task) => task.status === "in_progress").length;
	const counts = `Todo ${done}/${tasks.length}`;
	return doing === 0 ? counts : `${counts} · ${doing} doing`;
}
