import { createHash, randomBytes } from "node:crypto";
import {
	lstat,
	mkdir,
	open,
	readdir,
	rmdir,
	unlink,
	writeFile,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";

const SESSION = /^pdc-([\w.-]{1,12})-[a-f0-9]{16}$/;
const SNAPSHOT = /^[\w.-]{1,24}-[a-f0-9]{16}$/;
const LEGACY_SESSION = /^[a-f0-9]{8}-[a-f0-9]{3}$/;
const LEGACY_SNAPSHOT = /^[a-f0-9]{8}$/;

function safePart(value: string, fallback: string): string {
	const cleaned = value.replace(/[^A-Za-z0-9._-]/g, "_");
	return cleaned === "" ? fallback : cleaned.slice(0, 24);
}

export function sessionArchiveDir(dir: string, sessionId: string): string {
	// UUIDv7 prefixes are timestamps, not unique session keys.
	const prefix = safePart(sessionId, "session").slice(0, 12);
	const key = createHash("sha256").update(sessionId).digest("hex").slice(0, 16);
	return join(dir, `pdc-${prefix}-${key}`);
}

export function archiveFilePath(
	dir: string,
	sessionId: string,
	scope: string,
): string {
	return join(
		sessionArchiveDir(dir, sessionId),
		// Returning to the same leaf must not overwrite a previous snapshot.
		`${safePart(scope, "branch")}-${randomBytes(8).toString("hex")}`,
		"archive.md",
	);
}

export async function writeArchive(
	filePath: string,
	text: string,
): Promise<string> {
	const snapshot = dirname(filePath);
	const session = dirname(snapshot);
	await mkdir(session, { recursive: true, mode: 0o700 });
	if (!(await lstat(session)).isDirectory()) {
		throw new Error(`Invalid archive session directory: ${session}`);
	}
	await mkdir(snapshot, { mode: 0o700 });
	await writeFile(filePath, text, { flag: "wx", mode: 0o600 });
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

async function directories(dir: string) {
	try {
		const entries = await readdir(dir, { withFileTypes: true });
		return entries.filter((entry) => entry.isDirectory());
	} catch (error) {
		if (isMissing(error)) return [];
		throw error;
	}
}

// 0.8.0 used unmarked, truncated UUID directories. Require its file header too.
async function hasLegacyHeader(path: string): Promise<boolean> {
	const file = await open(path, "r");
	try {
		const buffer = Buffer.alloc(128);
		const { bytesRead } = await file.read(buffer);
		return /^# Archived conversation\n\nEntries before [\w.-]+, chronological\.\n/.test(
			buffer.toString("utf8", 0, bytesRead),
		);
	} finally {
		await file.close();
	}
}

export async function cleanupArchives(
	dir: string,
	retentionDays: number,
	options: { now?: number; keep?: string } = {},
): Promise<number> {
	if (retentionDays <= 0) return 0;
	const cutoff = (options.now ?? Date.now()) - retentionDays * 86_400_000;
	const keep = options.keep && basename(options.keep);
	const legacyKeep = keep?.match(SESSION)?.[1];
	let removed = 0;

	// archive.dir can be a shared directory. Never recurse into arbitrary trees.
	for (const session of await directories(dir)) {
		const legacy = LEGACY_SESSION.test(session.name);
		if (session.name === keep || session.name === legacyKeep) continue;
		if (!legacy && !SESSION.test(session.name)) continue;
		const pattern = legacy ? LEGACY_SNAPSHOT : SNAPSHOT;
		const sessionDir = join(dir, session.name);
		let changed = false;
		for (const snapshot of await directories(sessionDir)) {
			if (!pattern.test(snapshot.name)) continue;
			const folder = join(sessionDir, snapshot.name);
			const path = join(folder, "archive.md");
			try {
				const info = await lstat(path);
				if (!info.isFile() || info.mtimeMs >= cutoff) continue;
				if (legacy && !(await hasLegacyHeader(path))) continue;
				await unlink(path);
				removed++;
				changed = true;
			} catch (error) {
				if (!isMissing(error)) throw error;
				continue;
			}
			// rmdir only succeeds if no other files remain.
			await rmdir(folder).catch(() => {});
		}
		if (changed) await rmdir(sessionDir).catch(() => {});
	}
	return removed;
}
