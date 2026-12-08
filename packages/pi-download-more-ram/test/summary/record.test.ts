import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../src/config/index.ts";
import type { SummaryRecord } from "../../src/summary/contract.ts";
import {
	cleanTopic,
	modelRecord,
	parseStoredRecord,
} from "../../src/summary/record.ts";

const RECORD: SummaryRecord = {
	notice: DEFAULTS.guidance.archiveNotice,
	facts: ["ran pnpm test"],
	open: ["ship the parser"],
	done: [],
};

/** 每一处不合法都算未命中：宁可重算，也不带半份摘要进上下文。 */
const MALFORMED: [string, unknown][] = [
	["null", null],
	["a number", 42],
	["a string", "text"],
	["an array", []],
	["an empty object", {}],
	["a numeric notice", { ...RECORD, notice: 1 }],
	["a string facts", { ...RECORD, facts: "ran pnpm test" }],
	["facts with a non-string", { ...RECORD, facts: ["ok", 2] }],
	["a non-array open", { ...RECORD, open: {} }],
	["a numeric done", { ...RECORD, done: 1 }],
	["every field missing", { notice: undefined, facts: undefined }],
];

describe("parseStoredRecord", () => {
	for (const [label, stored] of MALFORMED) {
		it(`treats ${label} as a miss`, () => {
			expect(parseStoredRecord(stored)).toBeUndefined();
		});
	}

	it("keeps a valid record and drops unknown fields", () => {
		const parsed = parseStoredRecord({ ...RECORD, extra: "x" });

		expect(parsed).toEqual(RECORD);
		expect(Object.keys(parsed ?? {})).toEqual([
			"notice",
			"facts",
			"open",
			"done",
		]);
	});

	it("drops an old pointer list instead of carrying it forward", () => {
		const parsed = parseStoredRecord({
			...RECORD,
			pointers: ["When checking tests, read C:/cold/e-1-aaaa.md"],
		});

		expect(parsed).toEqual(RECORD);
		expect(Object.keys(parsed ?? {})).not.toContain("pointers");
	});

	it("does not let a stored __proto__ reach the prototype", () => {
		const stored = JSON.parse(
			'{"notice":"n","facts":[],"open":[],"done":[],"__proto__":{"polluted":true}}',
		);
		const parsed = parseStoredRecord(stored);

		expect(parsed).toEqual({
			notice: "n",
			facts: [],
			open: [],
			done: [],
		});
		expect(Object.keys(parsed ?? {})).toHaveLength(4);
		expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
	});
});

/** 孤立的 UTF-16 代理：高位后面没跟低位，或低位前面没有高位。 */
const LONE_SURROGATE =
	/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe("cleanTopic", () => {
	it("collapses whitespace and trims", () => {
		expect(cleanTopic("  auth   migration  ")).toBe("auth migration");
	});

	it("joins a multi-line topic into one line", () => {
		expect(cleanTopic("auth\nmigration")).toBe("auth migration");
	});

	it("truncates to 80 characters", () => {
		expect(cleanTopic("x".repeat(200))).toBe("x".repeat(80));
	});

	it("leaves an empty topic empty", () => {
		expect(cleanTopic("   ")).toBe("");
	});

	it("never cuts a surrogate pair in half at the limit", () => {
		const topic = cleanTopic(`${"a".repeat(79)}😀`);

		// tsconfig 的 lib 还没有 ES2024 的 String#isWellFormed，用同义正则判孤代理。
		expect(topic).not.toMatch(LONE_SURROGATE);
		expect(Array.from(topic)).toHaveLength(80);
		expect(topic).toBe(`${"a".repeat(79)}😀`);
	});

	it("drops a trailing surrogate pair instead of keeping half of it", () => {
		expect(cleanTopic(`${"a".repeat(80)}😀`)).toBe("a".repeat(80));
	});
});

describe("modelRecord", () => {
	it("preserves facts, open and done from parsed chunk replies", () => {
		const record = modelRecord(DEFAULTS.guidance, [
			{
				facts: ["ran pnpm test"],
				open: ["ship reduce"],
				done: ["parsed map"],
			},
		]);

		expect(record).toEqual({
			notice: DEFAULTS.guidance.archiveNotice,
			facts: ["ran pnpm test"],
			open: ["ship reduce"],
			done: ["parsed map"],
		});
	});
});
