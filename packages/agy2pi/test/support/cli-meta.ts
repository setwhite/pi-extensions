import { join } from "node:path";
import type {
	RunMeta,
	RunStatus,
	WorktreeCleanup,
} from "pi-herdr-subagents-lite/protocol";

export interface TestMetaInput {
	runsDir: string;
	id: string;
	cwd: string;
	status?: RunStatus;
	/** null 表示盘上没有 pane（僵尸记录）。 */
	paneId?: string | null;
	seq?: number;
	generation?: number;
	updatedAt?: number;
	stamp?: number;
	/** 非空表示该记录还挂着 worktree，值即 worktree 路径。 */
	worktree?: string;
	worktreeCleanup?: WorktreeCleanup;
}

/** 固定 runKey：测试要能按同一份目录名断言，不依赖真实随机源。 */
export function runKeyFor(id: string, stamp = 1_700_000_000_000): string {
	return `${stamp}-00000000-${id}`;
}

export function testMeta(input: TestMetaInput): RunMeta {
	const runKey = runKeyFor(input.id, input.stamp);
	const runDir = join(input.runsDir, runKey);
	const meta: RunMeta = {
		version: 1,
		id: input.id,
		runKey,
		status: input.status ?? "running",
		sessionFile: join(runDir, "session.jsonl"),
		runDir,
		cwd: input.cwd,
		args: [
			"--session",
			join(runDir, "session.jsonl"),
			"--exclude-tools",
			"ask",
		],
		env: { PI_SUBAGENT_DEPTH: "1" },
		kind: "pi",
		seq: input.seq ?? 0,
		generation: input.generation ?? 0,
		updatedAt: input.updatedAt ?? 1,
	};
	if (input.paneId !== null) {
		meta.paneId = input.paneId ?? "w1:p1";
	}
	if (input.worktree !== undefined) {
		meta.worktree = { workspaceId: "w9", path: input.worktree };
	}
	if (input.worktreeCleanup !== undefined) {
		meta.worktreeCleanup = input.worktreeCleanup;
	}
	return meta;
}
