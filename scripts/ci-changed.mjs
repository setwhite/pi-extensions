/**
 * 选出 CI 要检查的包，写成 pnpm 的 --filter 参数；没有要检查的就写空。
 * 用法：node scripts/ci-changed.mjs [基准提交]
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** 这些根文件不影响任何包的检查；其余根文件（锁文件、脚本、CI 等）一变就查全部。 */
const IGNORED = /^(?:[^/]+\.md|docs\/.*|\.gitignore|\.github\/workflows\/npm-publish\.yml|scripts\/ci-unpublished\.mjs)$/;
const ALL = "-r";

/** files 为 undefined 表示没有可靠基准，查全部。 */
export function selectFilter(files, isPackage) {
	if (!files) return ALL;
	const names = new Set();
	for (const file of files) {
		const name = /^packages\/([^/]+)\//.exec(file)?.[1];
		if (name) names.add(name);
		else if (!IGNORED.test(file)) return ALL;
	}
	return [...names]
		.filter(isPackage) // 整个删掉的包没得查
		.sort()
		// 开头的 ... 让 pnpm 连同依赖它的包一起查。
		.map((name) => `--filter ...${name}`)
		.join(" ");
}

/** 基准不是当前提交的祖先（强推、重跑旧任务）时，差异不可信。 */
export function changedFiles(base, cwd = process.cwd()) {
	const git = (...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
	if (!base || git("merge-base", "--is-ancestor", base, "HEAD").status !== 0)
		return undefined;
	// 关掉改名识别：文件从 A 包移到 B 包时，两个包都要查。
	const diff = git("diff", "--name-only", "--no-renames", "-z", base, "HEAD");
	return diff.status === 0 ? diff.stdout.split("\0").filter(Boolean) : undefined;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const filter = selectFilter(changedFiles(process.argv[2]), (name) =>
		existsSync(`packages/${name}/package.json`),
	);
	console.log(filter || "没有包需要检查");
	if (process.env.GITHUB_OUTPUT)
		appendFileSync(process.env.GITHUB_OUTPUT, `filter=${filter}\n`);
}
