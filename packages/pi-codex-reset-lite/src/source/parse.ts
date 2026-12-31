import type { Post, ResetEvent, Snapshot } from "../news/index.ts";

type Raw = Record<string, unknown>;

function record(value: unknown): Raw | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Raw)
		: undefined;
}

function string(value: unknown): string {
	return typeof value === "string" ? value : "";
}

/** 没写时区的时间没法换算，按没给处理。 */
function time(value: unknown): number {
	const text = string(value);
	return /(?:Z|[+-]\d\d:\d\d)$/i.test(text) ? Date.parse(text) || 0 : 0;
}

/** 帖子会进终端：换行压成空格，去掉控制符和不可见字符。 */
function plain(value: unknown): string {
	return string(value)
		.replace(/\s+/g, " ")
		.replace(/[\p{Cc}\p{Cf}]/gu, "")
		.trim();
}

function link(value: unknown): string {
	const url = string(value);
	return /^https:\/\/[\x21-\x7e]+$/.test(url) ? url : "";
}

function latestPost(posts: unknown): Post | undefined {
	let latest: Post | undefined;
	for (const item of Array.isArray(posts) ? posts : []) {
		const raw = record(item);
		if (!raw) continue;
		const at = time(raw.publishedAt);
		if (latest && at < latest.at) continue;
		latest = {
			at,
			action: string(raw.action),
			text: plain(raw.originalText) || plain(raw.text),
			url: link(raw.url),
		};
	}
	return latest;
}

function window(value: Raw | undefined) {
	return { from: time(value?.from), through: time(value?.through) };
}

function parseEvent(value: unknown): ResetEvent | undefined {
	const raw = record(value);
	const type = raw?.type;
	if (!raw || (type !== "direct_reset" && type !== "reset_credit"))
		return undefined;
	const presentation = record(raw.presentation) ?? {};
	const receipt = record(presentation.receipt);
	const estimate = record(raw.estimate);
	const schedule = record(raw.schedule);
	const day = string(receipt?.day);
	const verifiedAt = string(receipt?.verifiedAt);
	return {
		type,
		phase: string(presentation.phase),
		expired: presentation.expired === true,
		createdAt: time(raw.createdAt),
		startedAt: time(presentation.startedAt),
		reportedAt: time(presentation.reportedAt),
		confirmedAt: time(raw.confirmedAt),
		redeemBefore: time(presentation.redeemBefore),
		receipt: receipt && {
			...window(record(receipt.observed)),
			verifiedAt: day && verifiedAt.startsWith(day) ? time(verifiedAt) : 0,
		},
		estimate: estimate && window(estimate),
		schedule: schedule && {
			...window(schedule),
			precision: string(schedule.precision),
		},
		post: latestPost(raw.posts),
	};
}

export function parseRevision(value: unknown): string {
	const revision = string(record(value)?.revision);
	if (!revision) throw new Error("Unexpected response");
	return revision;
}

/** 只留显示要用的字段。响应里的 outage 是 Codex 自己的故障，不代表来源不可用。 */
export function parseSnapshot(value: unknown): Snapshot {
	const raw = record(value);
	if (!raw || !Array.isArray(raw.events))
		throw new Error("Unexpected response");
	const health = record(raw.monitor)?.status;
	return {
		historyFrom: time(raw.historyFrom),
		healthy: health === undefined || health === "healthy",
		events: raw.events
			.map(parseEvent)
			.filter((event): event is ResetEvent => event !== undefined),
	};
}
