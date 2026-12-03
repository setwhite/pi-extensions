import { mkdirSync, mkdtempSync, utimesSync } from "node:fs";
import { readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pruneAgedDirs } from "../../src/run/index.ts";

const DAY = 86_400_000;

function runsDirWith(ages: Array<{ name: string; ageMs: number }>): {
	dir: string;
	now: number;
} {
	const dir = mkdtempSync(join(tmpdir(), "pi-herdr-prune-"));
	const now = Date.now();
	for (const entry of ages) {
		const path = join(dir, entry.name);
		mkdirSync(path, { recursive: true });
		const at = (now - entry.ageMs) / 1000;
		utimesSync(path, at, at);
	}
	return { dir, now };
}

describe("pruneAgedDirs", () => {
	it("removes only runs past the retention window", async () => {
		const { dir, now } = runsDirWith([
			{ name: "old", ageMs: 10 * DAY },
			{ name: "fresh", ageMs: DAY },
		]);

		await expect(pruneAgedDirs(dir, 5 * DAY, now)).resolves.toBe(1);
		await expect(readdir(dir)).resolves.toEqual(["fresh"]);
	});

	it("keeps everything when retention is disabled", async () => {
		const { dir, now } = runsDirWith([{ name: "old", ageMs: 100 * DAY }]);

		await expect(pruneAgedDirs(dir, 0, now)).resolves.toBe(0);
		await expect(readdir(dir)).resolves.toEqual(["old"]);
	});

	it("ignores a missing runs directory", async () => {
		await expect(
			pruneAgedDirs(join(tmpdir(), "pi-herdr-absent-dir"), DAY, Date.now()),
		).resolves.toBe(0);
	});

	it("prunes runKey directories in the runs and sessions trees alike", async () => {
		const names = [
			"1700000000000-00000000-old",
			"1800000000000-00000000-fresh",
		];
		const runs = runsDirWith([
			{ name: names[0] as string, ageMs: 10 * DAY },
			{ name: names[1] as string, ageMs: DAY },
		]);
		const sessions = runsDirWith([
			{ name: names[0] as string, ageMs: 10 * DAY },
			{ name: names[1] as string, ageMs: DAY },
		]);
		// 子会话文件住在 runKey 目录里一层，跟着整棵树一起删。
		await writeFile(
			join(sessions.dir, names[0] as string, "session.jsonl"),
			"{}",
			"utf8",
		);
		const at = (sessions.now - 10 * DAY) / 1000;
		utimesSync(join(sessions.dir, names[0] as string), at, at);

		await expect(pruneAgedDirs(runs.dir, 5 * DAY, runs.now)).resolves.toBe(1);
		await expect(
			pruneAgedDirs(sessions.dir, 5 * DAY, sessions.now),
		).resolves.toBe(1);

		await expect(readdir(runs.dir)).resolves.toEqual([names[1]]);
		await expect(readdir(sessions.dir)).resolves.toEqual([names[1]]);
	});
});
