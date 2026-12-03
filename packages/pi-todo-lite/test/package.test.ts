/** 改错了本地全绿，装包的用户才会崩。 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

interface PackageJson {
	files: string[];
	pi: { extensions: string[] };
}

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const pkg: PackageJson = JSON.parse(
	readFileSync(join(repoRoot, "package.json"), "utf-8"),
);

const tracked = execFileSync("git", ["ls-files"], {
	cwd: repoRoot,
	encoding: "utf-8",
})
	.split("\n")
	.filter(Boolean)
	.map((path) => path.replaceAll("\\", "/"));

const shipped = (path: string): boolean =>
	pkg.files.some((entry) => path === entry || path.startsWith(`${entry}/`));

/** 开发期专用、不进包：test/ 等目录，以及根目录下的 *.config.ts（vitest 配置）。 */
const development = (path: string): boolean =>
	["test/", "scripts/", "docs/"].some((prefix) => path.startsWith(prefix)) ||
	(!path.includes("/") && path.endsWith(".config.ts"));

describe("发布物", () => {
	it("生产代码全部落在 files 里（新增顶层文件或目录忘了加会在这里红）", () => {
		const missing = tracked.filter(
			(file) => file.endsWith(".ts") && !development(file) && !shipped(file),
		);
		expect(missing).toEqual([]);
	});

	it("test/ 与 docs/ 不进包", () => {
		const leaked = tracked.filter(
			(file) =>
				(file.startsWith("test/") || file.startsWith("docs/")) && shipped(file),
		);
		expect(leaked).toEqual([]);
	});

	it("files 的每一项都命中至少一个文件", () => {
		const empty = pkg.files.filter(
			(entry) =>
				!tracked.some((file) => file === entry || file.startsWith(`${entry}/`)),
		);
		expect(empty).toEqual([]);
	});

	it("CHANGELOG.md 随包发布（pi 靠它显示更新日志）", () => {
		expect(shipped("CHANGELOG.md")).toBe(true);
	});

	it("pi.extensions 指向的入口存在且随包发布", () => {
		const [declared] = pkg.pi.extensions;
		if (declared === undefined) throw new Error("pi.extensions is empty");
		const entry = declared.replace("./", "");
		expect(tracked).toContain(entry);
		expect(shipped(entry)).toBe(true);
	});
});
