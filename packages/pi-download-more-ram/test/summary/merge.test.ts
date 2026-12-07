import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../src/config/index.ts";
import type { SummaryRecord } from "../../src/summary/contract.ts";
import { mergeSummaries, renderSummary } from "../../src/summary/merge.ts";

const NOTICE = DEFAULTS.guidance.archiveNotice;
const EARLIER_POINTER = "When checking config, read C:/cold/e-1-aaaa.md";
const LATER_POINTER = "When checking tests, read C:/cold/e-2-bbbb.md";

/** 两条旧摘要：各一个未完成项、各一个已完成项，其中一项重复。 */
const EARLIER: SummaryRecord = {
	notice: NOTICE,
	facts: ["read src/config/schema.ts"],
	open: ["Ship the parser"],
	done: ["Read the config"],
	pointers: [EARLIER_POINTER],
};
const LATER: SummaryRecord = {
	notice: NOTICE,
	facts: ["ran pnpm test"],
	open: ["Wire the command"],
	done: ["Read the config"],
	pointers: [LATER_POINTER],
};

describe("mergeSummaries", () => {
	it("keeps every unfinished task in order", () => {
		expect(mergeSummaries([EARLIER, LATER]).open).toEqual([
			"Ship the parser",
			"Wire the command",
		]);
	});

	it("dedupes finished tasks", () => {
		expect(mergeSummaries([EARLIER, LATER]).done).toEqual(["Read the config"]);
	});

	it("keeps both pointers verbatim", () => {
		expect(mergeSummaries([EARLIER, LATER]).pointers).toEqual([
			EARLIER_POINTER,
			LATER_POINTER,
		]);
	});

	it("keeps every fact without repeating the notice", () => {
		const merged = mergeSummaries([EARLIER, LATER]);
		const text = renderSummary(merged);

		expect(merged.facts).toEqual([
			"read src/config/schema.ts",
			"ran pnpm test",
		]);
		expect(text.split(NOTICE).length - 1).toBe(1);
	});

	it("returns an empty record for no summary", () => {
		expect(mergeSummaries([])).toEqual({
			notice: "",
			facts: [],
			open: [],
			done: [],
			pointers: [],
		});
	});
});

describe("renderSummary", () => {
	const text = renderSummary(mergeSummaries([EARLIER, LATER]));

	it("lists both unfinished tasks", () => {
		expect(text).toContain("- Ship the parser");
		expect(text).toContain("- Wire the command");
	});

	it("lists a finished task once", () => {
		expect(text.split("Read the config").length - 1).toBe(1);
	});

	it("keeps both pointer lines unchanged", () => {
		expect(text.split("\n")).toContain(EARLIER_POINTER);
		expect(text.split("\n")).toContain(LATER_POINTER);
	});
});
