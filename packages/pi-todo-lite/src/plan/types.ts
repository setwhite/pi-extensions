export type Status = "pending" | "in_progress" | "completed";

export type Task = {
	content: string;
	status: Status;
};

export const STATUSES = ["pending", "in_progress", "completed"] as const;
