import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	outputPath,
	runDirOf,
	runKeyOf,
	sessionDirOf,
	sessionFileOf,
} from "../../src/protocol/index.ts";

/** 固定随机序列：让 runKey 的格式与排序断言不依赖真实随机源。 */
function stubRandom(values: number[]): () => number {
	let index = 0;
	return () => {
		const value = values[index % values.length] ?? 0;
		index += 1;
		return value;
	};
}

describe("runKeyOf", () => {
	it("joins a sortable timestamp, a short random token and the id", () => {
		expect(
			runKeyOf({ id: "alpha", now: 1_700_000_000_000, random: () => 0 }),
		).toBe("1700000000000-00000000-alpha");
		expect(
			runKeyOf({ id: "alpha", now: 1_700_000_000_000, random: () => 0.5 }),
		).toMatch(/^\d{13}-[0-9a-z]{8}-alpha$/);
	});

	it("keeps lexicographic order equal to spawn order", () => {
		const keys = ["0123456789012", "1700000000000", "9999999999999"].map(
			(now) => runKeyOf({ id: "alpha", now: Number(now), random: () => 0 }),
		);

		expect([...keys].sort()).toEqual(keys);
	});

	it("keeps ids with separators intact and file-name safe", () => {
		const key = runKeyOf({ id: "my_run-2", now: 5, random: () => 0 });

		expect(key).toBe("0000000000005-00000000-my_run-2");
		expect(key).toMatch(/^[0-9a-z_-]+$/);
	});

	it("draws the short token from the injected random source", () => {
		const first = runKeyOf({ id: "alpha", now: 1, random: stubRandom([0.1]) });
		const same = runKeyOf({ id: "alpha", now: 1, random: stubRandom([0.1]) });
		const other = runKeyOf({ id: "alpha", now: 1, random: stubRandom([0.9]) });

		expect(same).toBe(first);
		expect(other).not.toBe(first);
		// 0.1 * 36 = 3 -> alphabet[3] = "3"；0.9 * 36 = 32 -> alphabet[32] = "w"。
		expect(first).toBe("0000000000001-33333333-alpha");
		expect(other).toBe("0000000000001-wwwwwwww-alpha");
	});

	it("keeps the short token inside the alphabet even at the range edges", () => {
		const low = runKeyOf({ id: "alpha", now: 1, random: () => 0 });
		const high = runKeyOf({ id: "alpha", now: 1, random: () => 1 });

		expect(low.slice(14, 22)).toBe("00000000");
		expect(high.slice(14, 22)).toBe("zzzzzzzz");
	});
});

describe("run layout", () => {
	it("names each turn's output file by its result seq", () => {
		expect(outputPath("/data/runs/key", 2)).toBe(
			join("/data/runs/key", "output-2.md"),
		);
	});

	it("puts the run directory and the session directory under the same key, one level deep", () => {
		const key = runKeyOf({ id: "alpha", now: 1, random: () => 0 });

		expect(runDirOf("/data/runs", key)).toBe(join("/data/runs", key));
		expect(sessionDirOf("/data/sessions", key)).toBe(
			join("/data/sessions", key),
		);
		expect(sessionFileOf(sessionDirOf("/data/sessions", key))).toBe(
			join("/data/sessions", key, "session.jsonl"),
		);
	});
});
