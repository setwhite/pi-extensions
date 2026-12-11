import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AtomicIo } from "./atomic.ts";
import { writeAtomic } from "./atomic.ts";
import { metaPath } from "./paths.ts";
import type { RunStatus } from "./status.ts";

/** stop(removeWorktree) 的结果；写进 run.json 后跨进程可见。 */
export const WORKTREE_CLEANUPS = [
	"removed",
	"kept",
	"failed",
	"not_applicable",
] as const;

export type WorktreeCleanup = (typeof WORKTREE_CLEANUPS)[number];

/**
 * 每个 run 一份 <runDir>/run.json：CLI 进程之间只靠它交接所有权。
 * 不设全局索引，避免多个短命进程并发写同一个文件。
 */
export interface RunMeta {
	version: 1;
	id: string;
	runKey: string;
	status: RunStatus;
	paneId?: string;
	sessionFile: string;
	runDir: string;
	cwd: string;
	args: string[];
	env: Record<string, string>;
	kind: string;
	worktree?: { workspaceId: string; path: string };
	worktreeCleanup?: WorktreeCleanup;
	seq: number;
	/** 跨进程所有权代次：新进程接管时递增，旧等待进程据此让位。 */
	generation: number;
	updatedAt: number;
}

const STATUSES: readonly string[] = [
	"starting",
	"running",
	"interrupting",
	"needs_input",
	"done",
	"failed",
	"cancelled",
];

/** 只认必需字段的形状：坏 JSON 与半截文件一律当作没有记录。 */
function isMeta(value: unknown): value is RunMeta {
	if (typeof value !== "object" || value === null) {
		return false;
	}
	const meta = value as Record<string, unknown>;
	return (
		meta.version === 1 &&
		typeof meta.id === "string" &&
		typeof meta.runKey === "string" &&
		typeof meta.status === "string" &&
		STATUSES.includes(meta.status) &&
		typeof meta.runDir === "string" &&
		typeof meta.seq === "number" &&
		typeof meta.generation === "number" &&
		typeof meta.updatedAt === "number"
	);
}

export async function readRunMeta(
	runDir: string,
): Promise<RunMeta | undefined> {
	let raw: string;
	try {
		raw = await readFile(metaPath(runDir), "utf8");
	} catch {
		return undefined;
	}
	try {
		const parsed: unknown = JSON.parse(raw);
		return isMeta(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

export async function writeRunMeta(
	runDir: string,
	meta: RunMeta,
	io?: AtomicIo,
): Promise<void> {
	await writeAtomic(metaPath(runDir), JSON.stringify(meta), io);
}

/** 扫 runs/ 一级子目录；缺 run.json 或坏 JSON 的目录直接跳过，按 updatedAt 降序。 */
export async function listRunMetas(runsDir: string): Promise<RunMeta[]> {
	const entries = await readdir(runsDir, { withFileTypes: true }).catch(
		() => [],
	);
	const metas: RunMeta[] = [];
	for (const entry of entries) {
		if (!entry.isDirectory()) {
			continue;
		}
		const meta = await readRunMeta(join(runsDir, entry.name));
		if (meta !== undefined) {
			metas.push(meta);
		}
	}
	return metas.sort((left, right) => right.updatedAt - left.updatedAt);
}
