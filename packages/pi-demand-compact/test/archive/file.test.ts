import {
	mkdir,
	mkdtemp,
	readFile,
	rm,
	stat,
	utimes,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	archiveFilePath,
	cleanupArchives,
	sessionArchiveDir,
	writeArchive,
} from "../../src/archive/index.ts";

const dirs: string[] = [];
afterEach(async () => {
	for (const dir of dirs.splice(0))
		await rm(dir, { recursive: true, force: true });
});

async function temporaryDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "pi-demand-compact-files-"));
	dirs.push(dir);
	return dir;
}

describe("archive files", () => {
	it("isolates files by session and branch scope and creates directories", async () => {
		const base = await temporaryDir();
		const first = archiveFilePath(base, "session:a/b", "leaf:1");
		const second = archiveFilePath(base, "session:a/b", "leaf:2");
		expect(first).not.toBe(second);
		expect(first).toContain("session_a_b");
		expect(first).toContain("leaf_1");
		expect(first).toContain("archive.md");
		await writeArchive(first, "first");
		await writeArchive(second, "second");
		expect(await readFile(first, "utf8")).toBe("first");
		expect(await readFile(second, "utf8")).toBe("second");
	});

	it("removes old archive files and directories while keeping recent and current session files", async () => {
		const base = await temporaryDir();
		const now = new Date("2026-12-28T00:00:00Z");
		const old = new Date(now.getTime() - 31 * 86_400_000);
		const recent = new Date(now.getTime() - 29 * 86_400_000);
		const oldFile = archiveFilePath(base, "old-session", "old-leaf");
		const recentFile = archiveFilePath(base, "recent-session", "recent-leaf");
		const keepFile = archiveFilePath(base, "current-session", "old-leaf");
		await writeArchive(oldFile, "old");
		await writeArchive(recentFile, "recent");
		await writeArchive(keepFile, "keep");
		await utimes(oldFile, old, old);
		await utimes(recentFile, recent, recent);
		await utimes(keepFile, old, old);

		const removed = await cleanupArchives(base, 30, {
			now: now.getTime(),
			keep: sessionArchiveDir(base, "current-session"),
		});
		expect(removed).toBe(1);
		await expect(stat(oldFile)).rejects.toThrow();
		expect(await readFile(recentFile, "utf8")).toBe("recent");
		expect(await readFile(keepFile, "utf8")).toBe("keep");
		await expect(
			stat(sessionArchiveDir(base, "old-session")),
		).rejects.toThrow();
	});

	it("leaves unrelated files and directories alone, including files named archive.md", async () => {
		const base = await temporaryDir();
		const file = archiveFilePath(base, "session", "leaf");
		await writeArchive(file, "expired");
		const unrelated = [
			join(base, "config.json"),
			join(base, "project", "docs", "archive.md"),
			join(base, "01a2bd09-df8", "12345678", "archive.md"),
			join(dirname(file), "notes.txt"),
		];
		for (const path of unrelated) {
			await mkdir(dirname(path), { recursive: true });
			await writeFile(path, "unrelated");
		}
		const empty = join(base, "empty");
		await mkdir(empty);
		for (const path of [file, ...unrelated]) await utimes(path, 1, 1);
		expect(await cleanupArchives(base, 30)).toBe(1);
		await expect(stat(file)).rejects.toThrow();
		for (const path of unrelated)
			expect(await readFile(path, "utf8")).toBe("unrelated");
		expect((await stat(empty)).isDirectory()).toBe(true);
	});

	it("isolates sessions with a shared UUID prefix and repeated snapshots of one leaf", async () => {
		const base = await temporaryDir();
		const a = "01a2bd09-df81-76e9-b963-250d4be17e1e";
		const b = "01a2bd09-df85-76e9-b963-250e555979ac";
		expect(sessionArchiveDir(base, a)).not.toBe(sessionArchiveDir(base, b));
		const first = archiveFilePath(base, a, "abcde123");
		const second = archiveFilePath(base, a, "abcde123");
		await writeArchive(first, "first");
		await writeArchive(second, "second");
		expect(await readFile(first, "utf8")).toBe("first");
		expect(await readFile(second, "utf8")).toBe("second");
		await expect(writeArchive(first, "overwrite")).rejects.toMatchObject({
			code: "EEXIST",
		});
		expect(dirname(sessionArchiveDir(base, ".."))).toBe(base);
		expect(dirname(dirname(archiveFilePath(base, a, "..")))).toBe(
			sessionArchiveDir(base, a),
		);
	});

	it("recognizes expired 0.8 snapshots but protects the active legacy directory", async () => {
		const base = await temporaryDir();
		const file = join(base, "01a2bd09-df8", "12345678", "archive.md");
		await mkdir(dirname(file), { recursive: true });
		await writeFile(
			file,
			"# Archived conversation\n\nEntries before abcdef01, chronological.\n\n",
		);
		await utimes(file, 1, 1);
		const keep = sessionArchiveDir(
			base,
			"01a2bd09-df81-76e9-b963-250d4be17e1e",
		);
		expect(await cleanupArchives(base, 30, { keep })).toBe(0);
		expect(await cleanupArchives(base, 30)).toBe(1);
	});

	it("disables cleanup when retentionDays is zero or the directory is missing", async () => {
		const base = await temporaryDir();
		const file = archiveFilePath(base, "session", "leaf");
		await writeArchive(file, "old");
		const old = new Date(Date.now() - 100 * 86_400_000);
		await utimes(file, old, old);
		expect(await cleanupArchives(base, 0)).toBe(0);
		expect(await readFile(file, "utf8")).toBe("old");
		expect(await cleanupArchives(join(base, "missing"), 30)).toBe(0);
	});
});
