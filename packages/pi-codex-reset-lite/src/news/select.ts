import type {
	News,
	NewsStatus,
	ResetEvent,
	ResetType,
	Snapshot,
} from "./types.ts";

const RUNNING = ["in_progress", "mostly"];

function sameDay(a: number, b: number): boolean {
	return new Date(a).toDateString() === new Date(b).toDateString();
}

function news(
	status: NewsStatus,
	event: ResetEvent,
	from: number,
	to = from,
	estimated = false,
): News {
	return { status, from, to, estimated, post: event.post };
}

/** 预告：时间没到按把握程度分级；当天已过报「未确认」，隔天就不再提。 */
function forecast(event: ResetEvent, now: number): News | undefined {
	const { estimate, schedule } = event;
	const deadline = schedule?.through || schedule?.from || 0;
	const byDeadline = schedule?.precision === "deadline";
	const estimated = Boolean(estimate?.from || estimate?.through);

	let from = byDeadline ? deadline : schedule?.from || deadline;
	let to = deadline;
	if (estimated) {
		from = estimate?.from || estimate?.through || 0;
		to = estimate?.through || from;
	}

	if (!from) return news("announced", event, 0);
	if (to <= now)
		return sameDay(to, now)
			? news("not confirmed", event, from, to, estimated)
			: undefined;
	if (deadline && deadline <= now) return undefined;
	if (estimated) return news("possible", event, from, to, true);
	if (byDeadline) return news("by", event, from, to);
	if (schedule?.precision === "approximate")
		return news("possible", event, from, to);
	return news("planned", event, from, to);
}

/** 没有起始时间的帖子只能证明「有进展」，不能说已经启动。 */
function progress(event: ResetEvent): News {
	const at = event.startedAt || event.reportedAt || event.post?.at || 0;
	if (event.phase === "mostly") return news("mostly done", event, at);
	return news(event.startedAt ? "started" : "in progress", event, at);
}

/** 从一类重置里挑当前最该看的一条：进行中 > 预告 > 今天的结果 > 兑换期限 > 待确认 > 上一次。 */
export function selectNews(
	{ events, historyFrom }: Snapshot,
	type: ResetType,
	now: number,
): News | undefined {
	let next: News | undefined;
	let redeem: News | undefined;
	let result: News | undefined;
	let previous: News | undefined;
	let pending: News | undefined;

	const later = (current: News | undefined, candidate: News): News =>
		!current || candidate.to > current.to ? candidate : current;

	for (const event of events) {
		if (event.type !== type) continue;
		const { phase, receipt } = event;
		const updated = Math.max(
			event.createdAt,
			event.startedAt,
			event.post?.at ?? 0,
		);
		const active = !event.expired && updated >= historyFrom;

		if (event.post?.action === "withdraw") {
			if (sameDay(updated, now))
				result = later(result, news("canceled", event, updated));
			continue;
		}

		if (
			type === "reset_credit" &&
			phase !== "announced" &&
			event.redeemBefore > now &&
			(!redeem || event.redeemBefore < redeem.from)
		)
			redeem = news("use by", event, event.redeemBefore);

		if (receipt || phase === "received" || phase === "completed") {
			const from = receipt?.from || receipt?.through || event.confirmedAt;
			const at = receipt?.through || from || receipt?.verifiedAt || updated;
			const start = from || at;
			if (!sameDay(at, now))
				previous = later(previous, news("last", event, start, at));
			else {
				const status =
					phase === "completed"
						? "done"
						: phase === "mostly"
							? "mostly done"
							: "partial";
				result = later(result, news(status, event, start, at));
			}
		} else if (active && RUNNING.includes(phase)) {
			return progress(event);
		} else if (!event.expired && phase === "announced") {
			const candidate = forecast(event, now);
			if (!candidate) continue;
			if (candidate.status === "not confirmed")
				pending = later(pending, candidate);
			else if (
				!next ||
				(candidate.from || Number.POSITIVE_INFINITY) <
					(next.from || Number.POSITIVE_INFINITY)
			)
				next = candidate;
		} else if (active) {
			pending = later(pending, news("pending", event, updated));
		}
	}

	return (
		next ??
		result ??
		redeem ??
		pending ??
		(type === "direct_reset" ? previous : undefined)
	);
}
