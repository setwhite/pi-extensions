/**
 * 三层边界的第二条闸：scripts/import-graph.mjs 管模块边，这里直接把「Core 零第三方」
 * 与「子侧零主侧依赖」写成可读断言，改坏时测试名就说明违反哪一条。
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const CORE = ["config", "herdr", "protocol", "run"];
/** 单文件 150 行上限的历史欠账：只减不增，新增文件一律不许进来。 */
const LONG_FILES = ["protocol/outbox.ts", "herdr/index.ts", "herdr/socket.ts"];
const LINE_BUDGET = 150;

function filesUnder(dir: string): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) {
			found.push(...filesUnder(path));
		} else if (entry.name.endsWith(".ts")) {
			found.push(path);
		}
	}
	return found;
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

function label(file: string): string {
	return relative(SRC, file).replaceAll("\\", "/");
}

describe("three-layer boundaries", () => {
	it("Core imports only node builtins and its own modules", () => {
		const violations: string[] = [];
		for (const module of CORE) {
			for (const file of filesUnder(join(SRC, module))) {
				for (const spec of specifiersOf(file)) {
					if (spec.startsWith(".") || spec.startsWith("node:")) continue;
					violations.push(`${label(file)} -> ${spec}`);
				}
			}
		}
		expect(violations).toEqual([]);
	});

	it("child imports protocol, config types and itself, never herdr/run/tool/extension or node:net", () => {
		const violations: string[] = [];
		for (const file of filesUnder(join(SRC, "child"))) {
			for (const spec of specifiersOf(file)) {
				if (/^\.\.\/(herdr|run|tool|extension)(\/|$)/.test(spec)) {
					violations.push(`${label(file)} -> ${spec}`);
				}
				if (spec === "node:net") {
					violations.push(`${label(file)} -> node:net`);
				}
			}
		}
		expect(violations).toEqual([]);
	});

	it("keeps every source file inside the 150 line budget", () => {
		const over = filesUnder(SRC)
			.map((file) => ({
				path: label(file),
				lines: readFileSync(file, "utf8").split("\n").length - 1,
			}))
			.filter((entry) => entry.lines > LINE_BUDGET)
			.map((entry) => `${entry.path}: ${entry.lines}`);

		expect(
			over.filter(
				(path) => !LONG_FILES.some((legacy) => path.startsWith(legacy)),
			),
		).toEqual([]);
	});

	it("root entry loads main and child only through dynamic import", () => {
		const source = readFileSync(join(SRC, "index.ts"), "utf8");

		expect(source).not.toMatch(/from\s+["']\.\/(extension|child)/);
		expect(source).toMatch(/import\("\.\/extension\/index\.ts"\)/);
		expect(source).toMatch(/import\("\.\/child\/index\.ts"\)/);
	});
});
