import {
	mkdir,
	readdir,
	rmdir,
	stat,
	unlink,
	writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

function safePart(value: string, fallback: string): string {
	const cleaned = value.replace(/[^A-Za-z0-9._-]/g, "_");
	return cleaned === "" ? fallback : cleaned.slice(0, 24);
}

export function sessionArchiveDir(dir: string, sessionId: string): string {
	return join(dir, safePart(sessionId, "session").slice(0, 12));
}

export function archiveFilePath(
	dir: string,
	sessionId: string,
	scope: string,
): string {
	return join(
		sessionArchiveDir(dir, sessionId),
		safePart(scope, "branch"),
		"archive.md",
	);
}

export async function writeArchive(
	filePath: string,
	text: string,
): Promise<string> {
	await mkdir(dirname(filePath), { recursive: true });
	await writeFile(filePath, text, "utf8");
	return filePath;
}

function isMissing(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		(error as { code?: unknown }).code === "ENOENT"
	);
}

export async function cleanupArchives(
	dir: string,
	retentionDays: number,
	options: { now?: number; keep?: string } = {},
): Promise<number> {
	if (retentionDays <= 0) return 0;
	const cutoff = (options.now ?? Date.now()) - retentionDays * 86_400_000;
	const keep = options.keep === undefined ? undefined : resolve(options.keep);
	let removed = 0;

	async function walk(current: string): Promise<void> {
		const entries = await readdir(current, { withFileTypes: true }).catch(
			(error) => {
				if (isMissing(error)) return [];
				throw error;
			},
		);
		for (const entry of entries) {
			const full = join(current, entry.name);
			if (keep !== undefined && resolve(full) === keep) continue;
			if (entry.isDirectory()) {
				await walk(full);
				try {
					if ((await readdir(full)).length === 0) await rmdir(full);
				} catch {
					// Concurrent or permission errors leave the directory in place.
				}
			} else if (entry.isFile()) {
				const info = await stat(full).catch((error) => {
					if (isMissing(error)) return undefined;
					throw error;
				});
				if (!info || info.mtimeMs >= cutoff) continue;
				try {
					await unlink(full);
					removed += 1;
				} catch (error) {
					if (!isMissing(error)) throw error;
				}
			}
		}
	}

	await walk(dir);
	return removed;
}
