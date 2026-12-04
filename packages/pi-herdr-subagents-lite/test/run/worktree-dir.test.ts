import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeWorktreeDir } from "../../src/run/worktree.ts";

const roots: string[] = [];

afterEach(() => {
	for (const root of roots.splice(0)) {
		rmSync(root, { recursive: true, force: true });
	}
});

function git(cwd: string, args: string[]): void {
	execFileSync("git", args, { cwd, stdio: "ignore" });
}

/** 一个真仓库加一条真的 git worktree：默认兜底实现最终要跑这段 git。 */
function repoWithWorktree(): { repo: string; path: string } {
	const repo = mkdtempSync(join(tmpdir(), "pi-herdr-git-"));
	roots.push(repo);
	git(repo, ["init", "-q"]);
	git(repo, [
		"-c",
		"user.email=test@example.com",
		"-c",
		"user.name=test",
		"commit",
		"-q",
		"--allow-empty",
		"-m",
		"init",
	]);
	const path = join(repo, "wt");
	git(repo, ["worktree", "add", "-q", "--detach", path]);
	return { repo, path };
}

describe("removeWorktreeDir", () => {
	it("removes a real checkout and treats a missing path as already gone", async () => {
		const { repo, path } = repoWithWorktree();
		expect(existsSync(path)).toBe(true);

		await removeWorktreeDir(repo, path);

		expect(existsSync(path)).toBe(false);
		// 幂等：目标已经不在了就直接算已清。
		await expect(removeWorktreeDir(repo, path)).resolves.toBeUndefined();
	});
});
