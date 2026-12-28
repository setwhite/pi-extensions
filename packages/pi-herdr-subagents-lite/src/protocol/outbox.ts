import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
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
	/** 只确认本次投递读到的条目，新到的条目继续留盘。 */
	acknowledge(keys: readonly string[]): Promise<void>;
}

/** 限制待投递结算数量，远大于一个合并窗口里的正常积累。 */
export const OUTBOX_MAX_ENTRIES = 64;

export function keyOf(sessionId: string, envelope: Envelope, at = 0): string {
	const attempt =
		envelope.attempt === undefined ? "" : `#try@${envelope.attempt}`;
	const base = `${sessionId}#${envelope.runKey ?? envelope.id}#${envelope.seq ?? 0}#${envelope.status}${attempt}`;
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

function parse(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/** 旧格式是一个数组，新发件箱只读它，不再改写它。 */
export function parseOutbox(text: string): OutboxEntry[] {
	const value = parse(text);
	return Array.isArray(value) ? value.filter(isEntry) : [];
}

async function readText(path: string): Promise<string | undefined> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}

async function list(dir: string): Promise<string[]> {
	try {
		return await readdir(dir);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
		throw error;
	}
}

function fileStem(key: string): string {
	return createHash("sha256").update(key).digest("hex");
}

/** 每条结算单独写入，两个父会话不会用旧快照覆盖对方的结算。 */
export function createOutbox(path: string, io?: AtomicIo): OutboxStore {
	const dir = `${path}.d`;

	const legacy = async (): Promise<OutboxEntry[]> =>
		parseOutbox((await readText(path)) ?? "");

	async function entries(): Promise<OutboxEntry[]> {
		const names = new Set(await list(dir));
		const stored = await Promise.all(
			[...names]
				.filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
				.map(async (name) => parse((await readText(join(dir, name))) ?? "")),
		);
		const unique = new Map<string, OutboxEntry>();
		for (const entry of [...stored.filter(isEntry), ...(await legacy())]) {
			if (!names.has(`${fileStem(entry.key)}.ack`))
				unique.set(entry.key, entry);
		}
		return [...unique.values()].sort(
			(a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key),
		);
	}

	async function acknowledge(keys: readonly string[]): Promise<void> {
		if (keys.length === 0) return;
		await mkdir(dir, { recursive: true });
		const oldKeys = new Set((await legacy()).map((entry) => entry.key));
		// 不同 key 没有共享文件。即使有一条失败也要等其余操作结束，再释放投递锁。
		const results = await Promise.allSettled(
			[...new Set(keys)].map(async (key) => {
				const stem = fileStem(key);
				const marker = join(dir, `${stem}.ack`);
				await writeAtomic(marker, "", io);
				await rm(join(dir, `${stem}.json`), { force: true });
				if (!oldKeys.has(key)) await rm(marker, { force: true });
			}),
		);
		for (const result of results) {
			if (result.status === "rejected") throw result.reason;
		}
	}

	return {
		async read(policy) {
			return trim(await entries(), policy);
		},
		async add(sessionId, envelopes, policy) {
			await mkdir(dir, { recursive: true });
			for (const envelope of envelopes) {
				const entry = entryOf(sessionId, envelope, policy.now);
				const target = join(dir, `${fileStem(entry.key)}.json`);
				if ((await readText(target)) === undefined)
					await writeAtomic(target, JSON.stringify(entry), io);
			}
			const current = await entries();
			const kept = trim(current, policy);
			const retained = new Set(kept.map((entry) => entry.key));
			await acknowledge(
				current
					.filter((entry) => !retained.has(entry.key))
					.map((entry) => entry.key),
			);
			return kept;
		},
		acknowledge,
	};
}
