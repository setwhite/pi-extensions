import { describe, expect, it } from "vitest";
import {
	type ResetEvent,
	type ResetType,
	selectNews,
} from "../../src/news/index.ts";
import { at, event, snapshot } from "../support/events.ts";

const NOW = at(10, 12);

function pick(
	events: ResetEvent[],
	type: ResetType = "direct_reset",
	now = NOW,
) {
	const found = selectNews(snapshot(...events), type, now);
	return found && [found.status, found.from, found.to];
}

describe("预告", () => {
	const estimate = { from: at(11, 1), through: at(11, 15) };

	it("有推算时用推算的时间，并标明不是官方时间", () => {
		const schedule = {
			from: at(10, 16),
			through: at(11, 16),
			precision: "date",
		};
		const found = selectNews(
			snapshot(event({ estimate, schedule })),
			"direct_reset",
			NOW,
		);
		expect(found).toMatchObject({
			status: "possible",
			from: estimate.from,
			to: estimate.through,
			estimated: true,
		});
	});

	it.each([
		["exact", "planned", at(11, 8)],
		["window", "planned", at(11, 8)],
		["approximate", "possible", at(11, 8)],
		["deadline", "by", at(11, 10)],
	])("%s 的原帖时间报 %s", (precision, status, from) => {
		const schedule = { from: at(11, 8), through: at(11, 10), precision };
		expect(pick([event({ schedule })])).toEqual([status, from, at(11, 10)]);
	});

	it("没给时间也要报出来", () => {
		expect(pick([event()])).toEqual(["announced", 0, 0]);
	});

	it("时间已过：当天报未确认，隔天不再提", () => {
		const past = event({ estimate: { from: at(10, 8), through: at(10, 11) } });
		expect(pick([past])?.[0]).toBe("not confirmed");
		expect(pick([past], "direct_reset", at(11, 0, 1))).toBeUndefined();
	});

	it("多条预告取最近的，没时间的排最后", () => {
		const soon = event({ estimate });
		const late = event({ estimate: { from: at(12), through: at(13) } });
		expect(pick([event(), late, soon])?.[1]).toBe(estimate.from);
	});
});

describe("进展与结果", () => {
	it("原帖没说启动时只报有进展", () => {
		const fields = { phase: "in_progress", reportedAt: at(10, 9) };
		expect(pick([event(fields)])).toEqual([
			"in progress",
			at(10, 9),
			at(10, 9),
		]);
		expect(pick([event({ ...fields, startedAt: at(10, 10) })])?.[0]).toBe(
			"started",
		);
	});

	it("进行中优先于下一条预告", () => {
		const planned = event({
			estimate: { from: at(11, 1), through: at(11, 2) },
		});
		const running = event({ phase: "mostly", startedAt: at(10, 10) });
		expect(pick([planned, running])?.[0]).toBe("mostly done");
	});

	it.each([
		["completed", "done"],
		["received", "partial"],
		["in_progress", "partial"],
	])("今天到账、阶段为 %s 时报 %s", (phase, status) => {
		const receipt = { from: at(10, 9), through: at(10, 10), verifiedAt: 0 };
		expect(pick([event({ phase, expired: true, receipt })])).toEqual([
			status,
			at(10, 9),
			at(10, 10),
		]);
	});

	it("没有新消息时给出最近一次重置", () => {
		const done = (day: number) =>
			event({ phase: "completed", confirmedAt: at(day, 9) });
		expect(pick([done(7), done(8), done(6)])).toEqual([
			"last",
			at(8, 9),
			at(8, 9),
		]);
	});

	it("撤回的预告只在当天提示", () => {
		const post = { at: at(10, 11), action: "withdraw", text: "", url: "" };
		expect(pick([event({ post })])?.[0]).toBe("canceled");
		expect(pick([event({ post })], "direct_reset", at(11, 1))).toBeUndefined();
	});

	it("很久没动静的进展不再当作当前消息", () => {
		const old = event({ phase: "in_progress", createdAt: at(2) });
		expect(pick([old])).toBeUndefined();
	});
});

describe("重置卡", () => {
	const card = (fields: Partial<ResetEvent>) =>
		event({ type: "reset_credit", ...fields });
	const issued = card({
		phase: "completed",
		confirmedAt: at(7),
		redeemBefore: at(20),
	});

	it("发完后提示最早的兑换期限", () => {
		const later = card({
			phase: "completed",
			confirmedAt: at(8),
			redeemBefore: at(25),
		});
		expect(pick([later, issued], "reset_credit")).toEqual([
			"use by",
			at(20),
			at(20),
		]);
	});

	it("旧卡的兑换期限不盖住新卡预告", () => {
		const estimate = { from: at(11), through: at(12) };
		expect(pick([issued, card({ estimate })], "reset_credit")?.[0]).toBe(
			"possible",
		);
	});

	it("过去的发卡不当作最近一次，也不混进直接重置", () => {
		const old = card({ phase: "completed", confirmedAt: at(7) });
		expect(pick([old], "reset_credit")).toBeUndefined();
		expect(pick([old])).toBeUndefined();
	});
});
