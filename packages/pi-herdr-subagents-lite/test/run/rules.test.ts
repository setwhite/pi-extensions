import { describe, expect, it } from "vitest";
import {
	canTransition,
	isActive,
	type RunStatus,
	truncateSummary,
} from "../../src/run/rules.ts";

describe("isActive", () => {
	it("counts only live phases", () => {
		const live: RunStatus[] = ["starting", "running", "interrupting"];
		const settled: RunStatus[] = ["needs_input", "done", "failed", "cancelled"];
		expect(live.every(isActive)).toBe(true);
		expect(settled.some(isActive)).toBe(false);
	});
});

describe("canTransition", () => {
	it("allows the documented edges", () => {
		expect(canTransition("starting", "running")).toBe(true);
		expect(canTransition("running", "interrupting")).toBe(true);
		expect(canTransition("interrupting", "running")).toBe(true);
		expect(canTransition("done", "running")).toBe(true);
		expect(canTransition("failed", "running")).toBe(true);
		// 续跑先占槽再开 pane：结算态回到 starting 是合法边。
		expect(canTransition("done", "starting")).toBe(true);
		expect(canTransition("needs_input", "starting")).toBe(true);
	});

	it("keeps cancelled terminal", () => {
		expect(canTransition("cancelled", "running")).toBe(false);
	});
});

describe("truncateSummary", () => {
	it("keeps short text untouched", () => {
		expect(truncateSummary("short", 10)).toEqual({
			summary: "short",
			truncated: false,
		});
	});

	it("cuts long text at the limit", () => {
		expect(truncateSummary("abcdef", 3)).toEqual({
			summary: "abc",
			truncated: true,
		});
	});
});
