import { readFile } from "node:fs/promises";
import { type AtomicIo, writeAtomic } from "./atomic.ts";
import type { Envelope } from "./result.ts";

export interface OutboxEntry {
	/** 写入它的会话：宿主 sessionManager.getSessionId()。别的会话的条目一律不投、不清。 */
	sessionId: string;
	/** 一次结算的身份：sessionId + runKey + seq + status。 */
	key: string;
	createdAt: number;
	envelope: Envelope;
}

export interface OutboxPolicy {
	now: number;
	/** 0 表示永不清理，与 pruneAgedDirs 一致。 */
	retentionMs: number;
	maxEntries: number;
}

export interface OutboxStore {
	read(policy: OutboxPolicy): Promise<OutboxEntry[]>;
	add(
		sessionId: string,
		envelopes: Envelope[],
		policy: OutboxPolicy,
	): Promise<OutboxEntry[]>;
	/** 只清这个会话的条目：别的会话的结算还在等它自己的 flush。 */
	clear(sessionId: string): Promise<void>;
}

/** 条数上限只防单文件无限增长；正常积累时它远大于一个合并窗口里的结算数。 */
export const OUTBOX_MAX_ENTRIES = 64;

export function keyOf(sessionId: string, envelope: Envelope, at = 0): string {
	const base = `${sessionId}#${envelope.runKey ?? envelope.id}#${envelope.seq ?? 0}#${envelope.status}`;
	// 卡死提醒不推进 seq：同一个静默窗口的重复入队要去重，两个窗口却必须各投一次。
	return envelope.notice === "stalled" ? `${base}#stall@${at}` : base;
}

export function entryOf(
	sessionId: string,
	envelope: Envelope,
	now: number,
): OutboxEntry {
	return {
		sessionId,
		key: keyOf(sessionId, envelope, now),
		createdAt: now,
		envelope,
	};
}

/** 分组内部最旧在前：总量淘汰要在会话之间公平，否则一个会话的堆积就能挤掉另一个会话的条目。 */
function groupBySession(entries: OutboxEntry[]): OutboxEntry[][] {
	const groups = new Map<string, OutboxEntry[]>();
	for (const entry of entries) {
		const group = groups.get(entry.sessionId) ?? [];
		group.push(entry);
		groups.set(entry.sessionId, group);
	}
	return [...groups.values()].map((group) =>
		group.sort((a, b) => a.createdAt - b.createdAt),
	);
}

/** 超上限时从条目最多的会话丢最旧的一条：单个会话的条目要等它自己堆满才轮到丢。 */
function oldest(group: OutboxEntry[]): number {
	const first = group[0];
	return first === undefined ? Number.POSITIVE_INFINITY : first.createdAt;
}

function evict(groups: OutboxEntry[][], total: number, limit: number): void {
	for (let left = total; left > limit; left -= 1) {
		// 空分组没有 createdAt，排到最后；groups[0] 因此总是非空的。
		groups.sort((a, b) => b.length - a.length || oldest(a) - oldest(b));
		const fullest = groups[0];
		if (fullest === undefined) return;
		fullest.shift();
	}
}

/** 过期与超上限都丢掉最旧的；读与写共用同一套规则。 */
export function trim(
	entries: OutboxEntry[],
	policy: OutboxPolicy,
): OutboxEntry[] {
	const live =
		policy.retentionMs <= 0
			? entries
			: entries.filter(
					(entry) => policy.now - entry.createdAt <= policy.retentionMs,
				);
	const groups = groupBySession(live);
	evict(groups, live.length, policy.maxEntries);
	return groups.flat();
}

export function merge(
	current: OutboxEntry[],
	incoming: OutboxEntry[],
	policy: OutboxPolicy,
): OutboxEntry[] {
	const merged = [...current];
	const seen = new Set(current.map((entry) => entry.key));
	for (const entry of incoming) {
		if (seen.has(entry.key)) {
			continue;
		}
		seen.add(entry.key);
		merged.push(entry);
	}
	return trim(merged, policy);
}

function isEntry(value: unknown): value is OutboxEntry {
	const entry = value as Partial<OutboxEntry> | undefined;
	return (
		typeof entry?.sessionId === "string" &&
		typeof entry.key === "string" &&
		typeof entry.createdAt === "number" &&
		typeof entry.envelope === "object" &&
		entry.envelope !== null
	);
}

/** 坏文件当作空 outbox：宁可重投一次，也不要让主代理卡在没有通知的状态。 */
export function parseOutbox(text: string): OutboxEntry[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return [];
	}
	return Array.isArray(parsed) ? parsed.filter(isEntry) : [];
}

async function load(path: string): Promise<OutboxEntry[]> {
	let text: string;
	try {
		text = await readFile(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			return [];
		}
		throw error;
	}
	return parseOutbox(text);
}

/** 结算先落盘：投递时机由调用方决定，进程重启后还能从这里补投（DEC-0077）。 */
export function createOutbox(path: string, io?: AtomicIo): OutboxStore {
	return {
		async read(policy) {
			return trim(await load(path), policy);
		},
		async add(sessionId, envelopes, policy) {
			const incoming = envelopes.map((envelope) =>
				entryOf(sessionId, envelope, policy.now),
			);
			const merged = merge(await load(path), incoming, policy);
			await writeAtomic(path, JSON.stringify(merged), io);
			return merged;
		},
		async clear(sessionId) {
			const rest = (await load(path)).filter(
				(entry) => entry.sessionId !== sessionId,
			);
			await writeAtomic(path, JSON.stringify(rest), io);
		},
	};
}
