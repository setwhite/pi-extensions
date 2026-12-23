import type { Status, Task } from "../plan/index.ts";

const MARKS: Record<Status, string> = {
	pending: " ",
	in_progress: "-",
	completed: "x",
};

export function toMarkdown(tasks: readonly Task[]): string {
	return tasks
		.map((task) => `- [${MARKS[task.status]}] ${task.content}`)
		.join("\n");
}

const CHECKLIST = /^\s*-\s*\[(.)\]\s*(.+)$/;

export function parseChecklist(text: string): Task[] {
	const tasks: Task[] = [];
	for (const line of text.split(/\r?\n/)) {
		const match = CHECKLIST.exec(line);
		if (match === null) continue;
		const content = (match[2] ?? "").trim();
		if (content === "") continue;
		const mark = match[1];
		tasks.push({
			content,
			status:
				mark?.toLowerCase() === MARKS.completed
					? "completed"
					: mark === MARKS.in_progress
						? "in_progress"
						: "pending",
		});
	}
	return tasks;
}

function pad(value: number): string {
	return String(value).padStart(2, "0");
}

export function exportFileName(pattern: string, at: Date): string {
	const stamp = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}`;
	return pattern.replaceAll("{timestamp}", stamp);
}
