import type { RunStatus } from "../protocol/index.ts";

export type { RunStatus } from "../protocol/index.ts";

export const ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

const ACTIVE: readonly RunStatus[] = ["starting", "running", "interrupting"];

const TRANSITIONS: Record<RunStatus, readonly RunStatus[]> = {
	starting: ["running", "failed", "cancelled"],
	running: ["interrupting", "needs_input", "done", "failed", "cancelled"],
	interrupting: ["running", "failed", "cancelled"],
	needs_input: ["starting", "running", "failed", "cancelled"],
	done: ["starting", "running", "cancelled"],
	failed: ["starting", "running", "cancelled"],
	cancelled: [],
};

export function isActive(status: RunStatus): boolean {
	return ACTIVE.includes(status);
}

export function canTransition(from: RunStatus, to: RunStatus): boolean {
	return TRANSITIONS[from].includes(to);
}

export function truncateSummary(
	value: string,
	limit: number,
): { summary: string; truncated: boolean } {
	if (value.length <= limit) {
		return { summary: value, truncated: false };
	}
	return { summary: value.slice(0, limit), truncated: true };
}

/**
 * 第 warnings 次静默提醒的累计时长。libuv 定时器可能提前约 1ms 触发，
 * 墙钟差值会少算一格，所以下界钳到 warnings 个窗口。
 */
export function stalledMs(
	warnMs: number,
	warnings: number,
	elapsed: number,
): number {
	return Math.max(warnings * warnMs, warnMs + Math.max(0, elapsed));
}
