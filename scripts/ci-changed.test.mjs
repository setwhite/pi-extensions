import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { changedFiles, selectFilter } from "./ci-changed.mjs";

const select = (...files) => selectFilter(files, (name) => name !== "gone");

test("只选改过的包，根文档不触发检查", () => {
	assert.equal(
		select("packages/b/src/x.ts", "packages/a/package.json", "packages/b/README.md", "README.md"),
		"--filter ...a --filter ...b",
	);
	assert.equal(select("README.md", "docs/ARCHITECTURE.md"), "");
	assert.equal(select("packages/gone/package.json"), "");
	assert.equal(select(), "");
});

test("共用文件变化或没有基准时查全部", () => {
	for (const file of ["pnpm-lock.yaml", "package.json", "scripts/check-imports.mjs", ".github/workflows/ci.yml"])
		assert.equal(select("packages/a/src/x.ts", file), "-r", file);
	assert.equal(selectFilter(undefined, () => true), "-r");
});

test("跨多次提交累计差异，移动文件算两边，基准不可信时放弃", (t) => {
	const cwd = mkdtempSync(join(tmpdir(), "ci-changed-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	const commit = (file, text) => {
		mkdirSync(dirname(join(cwd, file)), { recursive: true });
		writeFileSync(join(cwd, file), text);
		git("add", "-A");
		git("-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", file);
		return git("rev-parse", "HEAD");
	};
	git("init", "-q");
	const base = commit("packages/a/中文.ts", "same content\n");
	mkdirSync(join(cwd, "packages/b"), { recursive: true });
	git("mv", "packages/a/中文.ts", "packages/b/moved.ts");
	commit("packages/c/x.ts", "c");
	const head = commit("packages/d/x.ts", "d");
	assert.deepEqual(changedFiles(base, cwd), [
		"packages/a/中文.ts",
		"packages/b/moved.ts",
		"packages/c/x.ts",
		"packages/d/x.ts",
	]);
	assert.deepEqual(changedFiles(head, cwd), []);

	git("reset", "-q", "--hard", base);
	assert.equal(changedFiles(head, cwd), undefined);
	assert.equal(changedFiles("", cwd), undefined);
	assert.equal(changedFiles("0".repeat(40), cwd), undefined);
});
