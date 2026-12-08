/**
 * scripts/import-graph.mjs 管模块边，这里把「一个模块一个目录、只经 index.ts 出口」
 * 与「fs、宿主、环境变量只在外壳」写成可读断言：挡住时测试名就说明违反哪一条。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import type { ThinkingLevel } from "../src/config/index.ts";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const MODULES = ["config", "cold-page", "summary", "compaction", "extension"];
/** 单文件上限，超过就按「谁变」拆。 */
const LINE_BUDGET = 150;
/** 只有 extension 是壳：其余四个模块的核不读时钟、环境变量与 home 目录。 */
const SHELL_FREE = ["config", "cold-page", "summary", "compaction"];
const CLOCK_OR_ENV = /Date\.now|new Date\(|\bhomedir\(|process\.env/;

/**
 * 思考级别是手抄宿主的：config 是叶子，不引宿主，漂移只能在这里编译失败。
 * pi-ai 改档位而 settings.ts 没跟上时，tsc 停在这一行。
 */
type HostLevel = NonNullable<
	NonNullable<
		Parameters<ExtensionContext["modelRegistry"]["streamSimple"]>[2]
	>["reasoning"]
>;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const LEVELS_MATCH_HOST: Same<ThinkingLevel, HostLevel> = true;
void LEVELS_MATCH_HOST;

/** 依赖白名单：模块 → 允许的非相对 import。没列出的模块什么都不许引。 */
const ALLOWED_IMPORTS: Record<string, readonly string[]> = {
	config: ["node:fs", "node:path"],
	"cold-page": ["node:fs/promises", "node:path"],
	summary: [],
	compaction: [],
	extension: ["node:child_process", "@earendil-works/pi-coding-agent"],
};

function filesUnder(directory: string): string[] {
	if (!existsSync(directory)) return [];
	const found: string[] = [];
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) found.push(...filesUnder(path));
		else if (entry.name.endsWith(".ts")) found.push(path);
	}
	return found;
}

function label(file: string): string {
	return relative(SRC, file).replaceAll("\\", "/");
}

function moduleOf(file: string): string {
	const [first] = label(file).split("/");
	return first === "index.ts" ? "." : (first ?? ".");
}

function specifiersOf(file: string): string[] {
	const source = readFileSync(file, "utf8");
	const found: string[] = [];
	for (const [, spec] of source.matchAll(
		/^\s*(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+from\s+)?["']([^"']+)["']/gm,
	)) {
		if (spec !== undefined) found.push(spec);
	}
	for (const [, spec] of source.matchAll(
		/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
	)) {
		if (spec !== undefined) found.push(spec);
	}
	return found;
}

describe("模块目录与出口", () => {
	it("每个模块一个目录，目录里都有 index.ts 作出口", () => {
		const directories = readdirSync(SRC, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name);

		expect(directories.length).toBeGreaterThan(0);
		expect(directories.filter((name) => !MODULES.includes(name))).toEqual([]);
		expect(
			directories.filter((name) => !existsSync(join(SRC, name, "index.ts"))),
		).toEqual([]);
	});

	it("src 顶层只放入口 index.ts", () => {
		const strays = filesUnder(SRC)
			.filter(
				(file) => !label(file).includes("/") && label(file) !== "index.ts",
			)
			.map(label);

		expect(strays).toEqual([]);
	});

	it("跨模块只从对方 index.ts 进", () => {
		const violations: string[] = [];
		for (const file of filesUnder(SRC)) {
			for (const spec of specifiersOf(file)) {
				const crossModule = /^\.{1,2}\/([a-z-]+)\/(.+)$/.exec(spec);
				if (crossModule !== null && crossModule[2] !== "index.ts") {
					violations.push(`${label(file)} -> ${spec}`);
				}
			}
		}

		expect(violations).toEqual([]);
	});

	it("非相对 import 只出现在白名单模块里", () => {
		const violations: string[] = [];
		for (const file of filesUnder(SRC)) {
			const allowed = ALLOWED_IMPORTS[moduleOf(file)] ?? [];
			for (const spec of specifiersOf(file)) {
				if (spec.startsWith(".")) continue;
				if (!allowed.includes(spec)) {
					violations.push(`${label(file)} -> ${spec}`);
				}
			}
		}

		expect(violations).toEqual([]);
	});

	it("环境变量只在 extension 里读", () => {
		const violations = filesUnder(SRC)
			.filter((file) => moduleOf(file) !== "extension")
			.filter((file) => /process\.env/.test(readFileSync(file, "utf8")))
			.map(label);

		expect(violations).toEqual([]);
	});

	it("四个非壳模块都不读时钟、环境变量与 home 目录", () => {
		const violations = SHELL_FREE.flatMap((module) =>
			filesUnder(join(SRC, module)).flatMap((file) =>
				CLOCK_OR_ENV.test(readFileSync(file, "utf8")) ? [label(file)] : [],
			),
		);

		expect(violations).toEqual([]);
	});

	it("时钟与环境的守卫认得它要拦的写法", () => {
		for (const sample of [
			"const at = Date.now();",
			"const at = new Date(0);",
			"const home = homedir();",
			"const dir = process.env.HOME;",
		]) {
			expect(CLOCK_OR_ENV.test(sample), sample).toBe(true);
		}
		expect(CLOCK_OR_ENV.test("const now = deps.now();")).toBe(false);
	});

	it("每个源文件都不超过 150 行", () => {
		const over = filesUnder(SRC)
			.map((file) => ({
				path: label(file),
				lines: readFileSync(file, "utf8").split("\n").length - 1,
			}))
			.filter((entry) => entry.lines > LINE_BUDGET)
			.map((entry) => `${entry.path}: ${entry.lines}`);

		expect(over).toEqual([]);
	});
});
