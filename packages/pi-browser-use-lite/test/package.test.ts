/**
 * 发布物断言：src 与 browser-extension 都要随包走。扩展目录漏发时本地全绿，只有装包的用户发现连不上 Chrome。
 * 只需 git 索引与 package.json，不联网、不打包。
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

interface PackageJson {
	files: string[];
	pi: { extensions: string[] };
}

interface Manifest {
	background: { service_worker: string };
}

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const pkg: PackageJson = JSON.parse(
	readFileSync(join(repoRoot, "package.json"), "utf-8"),
);
const manifest: Manifest = JSON.parse(
	readFileSync(join(repoRoot, "browser-extension", "manifest.json"), "utf-8"),
);

const tracked = execFileSync("git", ["ls-files"], {
	cwd: repoRoot,
	encoding: "utf-8",
})
	.split("\n")
	.filter(Boolean)
	.map((path) => path.replaceAll("\\", "/"));

/** 是否随包发布：`files` 的每一项既可以是文件，也可以是目录前缀。 */
const shipped = (path: string): boolean =>
	pkg.files.some((entry) => path === entry || path.startsWith(`${entry}/`));

/** 开发期专用、不进包：test/ 等目录，以及包根下的 *.config.ts（vitest 配置）。 */
const development = (path: string): boolean =>
	["test/", "scripts/", "docs/", "_repos/"].some((prefix) =>
		path.startsWith(prefix),
	) ||
	(!path.includes("/") && path.endsWith(".config.ts"));

describe("发布物", () => {
	it("生产代码全部落在 files 里（新增顶层目录忘了加会在这里红）", () => {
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
		const [relativeEntry] = pkg.pi.extensions;
		if (relativeEntry === undefined)
			throw new Error("package.json 的 pi.extensions 为空");
		const entry = relativeEntry.replace("./", "");
		expect(tracked).toContain(entry);
		expect(shipped(entry)).toBe(true);
	});

	it("browser-extension 随包发布，manifest 与它引用的 service worker 都在", () => {
		expect(tracked).toContain("browser-extension/manifest.json");
		expect(shipped("browser-extension/manifest.json")).toBe(true);
		const worker = `browser-extension/${manifest.background.service_worker}`;
		expect(tracked).toContain(worker);
		expect(shipped(worker)).toBe(true);
	});
});
