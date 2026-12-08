import { mkdir } from "node:fs/promises";
import { contentFingerprint } from "./fingerprint.ts";
import type { CacheTarget } from "./page.ts";
import { cacheFile } from "./paths.ts";
import { readText, writeReplacing } from "./store.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonRecord(
	body: string | undefined,
): Record<string, unknown> | undefined {
	if (body === undefined) return undefined;
	try {
		const parsed: unknown = JSON.parse(body);
		return isRecord(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

async function cacheLocation(
	target: CacheTarget,
): Promise<{ directory: string; path: string }> {
	const fingerprint = await contentFingerprint(target.content);
	return cacheFile(
		target.agentDir,
		target.sessionId,
		target.kind,
		target.id,
		fingerprint,
	);
}

/** 独立摘要缓存落盘（chunk / reduce / tool）：只写 `.summary.json`，绝不写 `.md` 原件。 */
export async function writeSummaryCache(
	target: CacheTarget,
	record: object,
): Promise<string> {
	const file = await cacheLocation(target);
	await mkdir(file.directory, { recursive: true });
	await writeReplacing(file.path, JSON.stringify(record));
	return file.path;
}

/** 读回独立摘要缓存。缺失、JSON 损坏、不是对象都当未命中，绝不抛错。 */
export async function readSummaryCache(
	target: CacheTarget,
): Promise<Record<string, unknown> | undefined> {
	const file = await cacheLocation(target);
	return parseJsonRecord(await readText(file.path));
}
