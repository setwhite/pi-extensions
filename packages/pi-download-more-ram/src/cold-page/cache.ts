import { mkdir } from "node:fs/promises";
import type { PageFiles, PageTarget } from "./page.ts";
import { filesFor, readText, writeReplacing } from "./store.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 预热缓存落盘，与原件同目录同前缀。字段由 summary 定，这里只要求是个 JSON 对象。 */
export async function writeSummary(
	target: PageTarget,
	record: object,
): Promise<PageFiles> {
	const files = await filesFor(target);
	await mkdir(files.directory, { recursive: true });
	await writeReplacing(files.summary, JSON.stringify(record));
	return files;
}

/** 读回预热缓存。缺失、JSON 损坏、不是对象都当未命中，绝不抛错。 */
export async function readSummary(
	target: PageTarget,
): Promise<Record<string, unknown> | undefined> {
	const files = await filesFor(target);
	const body = await readText(files.summary);
	if (body === undefined) return undefined;
	try {
		const parsed: unknown = JSON.parse(body);
		return isRecord(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}
