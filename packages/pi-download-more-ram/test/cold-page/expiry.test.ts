import { describe, expect, it } from "vitest";
import { isExpired } from "../../src/cold-page/expiry.ts";

const NOW = 1_800_000_000_000;
const RETENTION = 2_592_000_000;

describe("isExpired", () => {
	it("expires a file older than the retention window", () => {
		expect(isExpired(NOW - RETENTION - 1, NOW, RETENTION)).toBe(true);
	});

	it("keeps a file whose mtime is exactly on the boundary", () => {
		expect(isExpired(NOW - RETENTION, NOW, RETENTION)).toBe(false);
	});

	it("keeps a file newer than the window, including a future mtime", () => {
		expect(isExpired(NOW - 1, NOW, RETENTION)).toBe(false);
		expect(isExpired(NOW + 1000, NOW, RETENTION)).toBe(false);
	});

	it("keeps everything when pruning is off", () => {
		expect(isExpired(0, NOW, 0)).toBe(false);
	});
});
