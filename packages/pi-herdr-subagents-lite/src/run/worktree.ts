import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { HerdrError } from "../herdr/index.ts";
import { errorText } from "./errors.ts";
import { closePaneOf } from "./pane.ts";
import type { RunRecord, RunState, WorktreeCleanup } from "./state.ts";

/** 兜底清磁盘 checkout：默认实现是 removeWorktreeDir，测试可注入替身。 */
type RemoveWorktreeDir = (cwd: string, path: string) => Promise<void>;

function git(cwd: string, args: string[]): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		execFile("git", ["-C", cwd, ...args], (error) => {
			if (error === null) {
				resolve();
			} else {
				reject(error);
			}
		});
	});
}

async function exists(path: string): Promise<boolean> {
	return await stat(path).then(
		() => true,
		(error: NodeJS.ErrnoException) => {
			if (error.code === "ENOENT") {
				return false;
			}
			throw error;
		},
	);
}

/**
 * herdr 已经销毁 workspace 时只剩磁盘 checkout：按 git worktree remove 清一遍。
 * 目标路径已不存在就是已经清过了，不报错（幂等）。
 */
export async function removeWorktreeDir(
	cwd: string,
	path: string,
): Promise<void> {
	if (!(await exists(path))) {
		return;
	}
	await git(cwd, ["worktree", "remove", "--force", path]);
}

async function removeFromDisk(
	state: RunState,
	record: RunRecord,
): Promise<WorktreeCleanup> {
	const worktree = record.worktree;
	if (worktree === undefined) {
		return "not_applicable";
	}
	const remove: RemoveWorktreeDir =
		state.removeWorktreeDir ?? removeWorktreeDir;
	try {
		await remove(record.cwd, worktree.path);
		record.worktree = undefined;
		return "removed";
	} catch (error) {
		state.onProblem(
			`${record.id}: worktree cleanup failed: ${errorText(error)}`,
		);
		return "failed";
	}
}

async function removeByWorkspace(
	state: RunState,
	record: RunRecord,
): Promise<WorktreeCleanup> {
	const worktree = record.worktree;
	if (worktree === undefined) {
		return "not_applicable";
	}
	try {
		await state.client.removeWorktree(worktree.workspaceId);
		record.worktree = undefined;
		return "removed";
	} catch (error) {
		// workspace 被 herdr 自己收掉了：只剩磁盘 checkout，改走 git（research/0010 的事实一）。
		if (error instanceof HerdrError && error.code === "workspace_not_found") {
			return await removeFromDisk(state, record);
		}
		state.onProblem(
			`${record.id}: worktree cleanup failed: ${errorText(error)}`,
		);
		return "failed";
	}
}

/**
 * 回收 worktree：先 worktree.remove 再关 pane。顺序不能反 ——
 * pane.close 关掉 workspace 最后一个 pane 时 herdr 会连 workspace 一起销毁，
 * 之后再 worktree.remove 只会回 workspace_not_found。删失败也照样关 pane。
 */
export async function reclaimWorktree(
	state: RunState,
	record: RunRecord,
): Promise<WorktreeCleanup> {
	try {
		return await removeByWorkspace(state, record);
	} finally {
		await closePaneOf(state, record);
	}
}
