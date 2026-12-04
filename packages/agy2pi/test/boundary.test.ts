/**
 * 包边界闸：scripts/import-graph.mjs 管模块边，这里把「只认 Core」与
 * 「单文件 150 行」写成可读断言；改坏时测试名就说明违反哪一条。
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
/** 包外只允许这四个 Core 窄出口；根入口与 pi 薄壳一律不认。 */
const ALLOWED = ["config", "herdr", "protocol", "run"];
const LINE_BUDGET = 150;

function filesUnder(dir: string): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) found.push(...filesUnder(path));
		else if (entry.name.endsWith(".ts")) found.push(path);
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

describe("agy2pi 包边界", () => {
	it("包外只 import node 内置模块与 Core 窄出口", () => {
		const violations: string[] = [];
		for (const file of filesUnder(SRC)) {
			for (const spec of specifiersOf(file)) {
				if (spec.startsWith("node:")) continue;
				if (spec.startsWith(".")) continue;
				const match = /^pi-herdr-subagents-lite\/([^/]+)$/.exec(spec);
				if (match !== null && ALLOWED.includes(match[1] ?? "")) continue;
				violations.push(`${label(file)} -> ${spec}`);
			}
		}
		expect(violations).toEqual([]);
	});

	it("不碰 pi 宿主的根入口、薄壳与 typebox", () => {
		const source = filesUnder(SRC)
			.map((file) => readFileSync(file, "utf8"))
			.join("\n");
		expect(source).not.toMatch(/@earendil-works\/pi-coding-agent/);
		expect(source).not.toMatch(/from "typebox"/);
		expect(source).not.toMatch(
			/pi-herdr-subagents-lite\/(extension|tool|child)/,
		);
	});

	it("每个源文件都在 150 行以内", () => {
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
