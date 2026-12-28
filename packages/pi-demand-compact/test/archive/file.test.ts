import { mkdtemp, readFile, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
		await expect(stat(join(base, "old-session"))).rejects.toThrow();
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
