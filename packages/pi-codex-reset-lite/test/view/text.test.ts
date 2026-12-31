import { describe, expect, it } from "vitest";
import type { Snapshot } from "../../src/news/index.ts";
import { detailsText, statusText } from "../../src/view/index.ts";
import { at, event, snapshot } from "../support/events.ts";

const NOW = at(10, 12);
const HOUR = 60 * 60_000;

function state(value: Snapshot, checkedAt = NOW, error?: string) {
	return { saved: { checkedAt, revision: "r", snapshot: value }, error };
}

const POST = {
	at: at(10, 8),
	action: "announce",
	text: "Tomorrow = Reset",
	url: "https://x.com/a/status/1",
};
const possible = event({
	estimate: { from: at(11, 1), through: at(11, 15, 30) },
	post: POST,
});
const card = event({
	type: "reset_credit",
	phase: "completed",
	confirmedAt: at(9),
	redeemBefore: at(20, 8),
});

describe("底栏", () => {
	it("同一天只写一次日期，两类消息用点隔开", () => {
		expect(statusText(state(snapshot(possible, card)), NOW)).toBe(
			"reset possible 1/11 01:00–15:30 · card use by 1/20 08:00",
		);
	});

	it("跨天写两端日期，跨年带年份", () => {
		const estimate = { from: at(11, 22), through: at(12, 2) };
		expect(statusText(state(snapshot(event({ estimate }))), NOW)).toBe(
			"reset possible 1/11 22:00–1/12 02:00",
		);
		const last = event({
			phase: "completed",
			confirmedAt: new Date(2026, 11, 30, 10).getTime(),
		});
		expect(statusText(state(snapshot(last)), NOW)).toBe(
			"reset last 2026/12/30 10:00",
		);
	});

	it("没查过不占位置；没有消息和查不到分开说", () => {
		expect(
			statusText({ saved: undefined, error: undefined }, NOW),
		).toBeUndefined();
		expect(statusText({ saved: undefined, error: "Timeout" }, NOW)).toBe(
			"reset unavailable",
		);
		expect(statusText(state(snapshot()), NOW)).toBe("reset no news");
	});

	it("短暂失败继续显示旧消息，超过六小时不再显示", () => {
		const news = snapshot(possible);
		expect(statusText(state(news, NOW - 5 * HOUR, "Timeout"), NOW)).toContain(
			"possible",
		);
		expect(statusText(state(news, NOW - 7 * HOUR, "Timeout"), NOW)).toBe(
			"reset unavailable",
		);
	});
});

describe("详情", () => {
	it("标明推算，并附原帖、链接和来源", () => {
		expect(detailsText(state(snapshot(possible)), NOW)).toBe(
			[
				"Reset: possible 1/11 01:00–15:30 (estimated by AIHOT, not an official time)",
				"  Tomorrow = Reset",
				"  https://x.com/a/status/1",
				"Checked 1/10 12:00 · Source: AIHOT https://aihot.news/codex-reset",
			].join("\n"),
		);
	});

	it("失败原因和来源异常都写出来", () => {
		const text = detailsText(
			state({ ...snapshot(), healthy: false }, NOW, "HTTP 503"),
			NOW,
		);
		expect(text).toContain("No Codex reset news.");
		expect(text).toContain("News may be missing.");
		expect(text).toContain("Check failed: HTTP 503");
	});
});
