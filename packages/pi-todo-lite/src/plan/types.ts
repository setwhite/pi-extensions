export const STATUSES = ["pending", "in_progress", "completed"] as const;

export type Status = (typeof STATUSES)[number];

export type Task = {
	content: string;
	status: Status;
};
