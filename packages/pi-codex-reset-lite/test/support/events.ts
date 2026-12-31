import type { ResetEvent, Snapshot } from "../../src/news/index.ts";

/** 本机时区的 2027 年 1 月某时刻，测试不依赖运行环境的时区。 */
export function at(day: number, hour = 0, minute = 0): number {
	return new Date(2027, 0, day, hour, minute).getTime();
}

export function event(fields: Partial<ResetEvent> = {}): ResetEvent {
	return {
		type: "direct_reset",
		phase: "announced",
		expired: false,
		createdAt: at(10, 8),
		startedAt: 0,
		reportedAt: 0,
		confirmedAt: 0,
		redeemBefore: 0,
		...fields,
	};
}

export function snapshot(...events: ResetEvent[]): Snapshot {
	return { historyFrom: at(4), healthy: true, events };
}
