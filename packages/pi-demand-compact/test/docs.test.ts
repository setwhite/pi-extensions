/**
 * README 的配置示例与 DEFAULTS 对账：示例一旦过期，用户照抄就读到错的默认值。
 * 第一块列默认值，第二块是 prompt 覆盖示例。两块合起来要能通过真实校验器。
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULTS, loadConfig } from "../src/config/index.ts";

// Windows 检出默认 core.autocrlf=true，文件到手是 CRLF —— 解析前先归一
const read = (name: string): string =>
	readFileSync(new URL(`../${name}`, import.meta.url), "utf-8").replaceAll(
		"\r\n",
		"\n",
	);

function blocks(doc: string, label: string): Record<string, unknown>[] {
	const found = [...doc.matchAll(/```json\n([\s\S]*?)```/g)].map((match) =>
		JSON.parse(match[1] ?? ""),
	);
	if (found.length !== 2)
		throw new Error(`${label} 应有 2 个 json 代码块，实际 ${found.length}`);
	return found.map((value: unknown) => {
		if (value === null || typeof value !== "object" || Array.isArray(value))
			throw new Error(`${label} 的配置示例不是对象`);
		return value as Record<string, unknown>;
	});
}

function leafPaths(value: unknown, prefix = ""): string[] {
	return Object.entries(value as Record<string, unknown>).flatMap(
		([key, item]) => {
			const path = prefix === "" ? key : `${prefix}.${key}`;
			return item !== null && typeof item === "object" && !Array.isArray(item)
				? leafPaths(item, path)
				: [path];
		},
	);
}

function atPath(root: unknown, path: string): unknown {
	let current: unknown = root;
	for (const part of path.split(".")) {
		if (current === null || typeof current !== "object" || !(part in current))
			return undefined;
		current = (current as Record<string, unknown>)[part];
	}
	return current;
}

const ZH = blocks(read("README.zh-CN.md"), "README.zh-CN.md");
const EN = blocks(read("README.md"), "README.md");
const [ZH_DEFAULTS, ZH_PROMPT] = ZH as [
	Record<string, unknown>,
	Record<string, unknown>,
];
const [EN_DEFAULTS, EN_PROMPT] = EN as [
	Record<string, unknown>,
	Record<string, unknown>,
];

describe("README 的配置示例与 defaults.ts 对账", () => {
	it("中英两版示例解析出同样的两个对象", () => {
		expect(EN_DEFAULTS).toEqual(ZH_DEFAULTS);
		expect(EN_PROMPT).toEqual(ZH_PROMPT);
	});

	it("第一块的键正好是 DEFAULTS 去掉 prompt 的键，值逐字一致", () => {
		const { prompt: _prompt, ...rest } = DEFAULTS;
		const leaves = leafPaths(rest).sort();
		expect(leafPaths(ZH_DEFAULTS).sort()).toEqual(leaves);

		for (const path of leaves) {
			expect(atPath(ZH_DEFAULTS, path), path).toEqual(atPath(rest, path));
		}
	});

	it("两块合起来通过校验，解析结果等于默认值加示例覆盖", () => {
		const dir = mkdtempSync(join(tmpdir(), "pi-demand-compact-docs-"));
		try {
			const configPath = join(dir, "config.json");
			writeFileSync(
				configPath,
				JSON.stringify({ ...ZH_DEFAULTS, ...ZH_PROMPT }),
				"utf-8",
			);
			const resolved = loadConfig({ configPath });
			expect(resolved).toEqual({
				...DEFAULTS,
				prompt: { ...DEFAULTS.prompt, ...(ZH_PROMPT.prompt as object) },
			});
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
