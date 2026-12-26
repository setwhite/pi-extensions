/**
 * README 的配置示例与默认值对账：示例一旦过期，用户照着改就会读到错的默认值。
 * 默认值从 loadConfig 读：不存在的目录会回落到每一项的缺省值，省去再抄一份常量。
 */

import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRequestInputTool } from "../src/child/tool.ts";
import type { Config } from "../src/config/index.ts";
import { CONFIG_KEYS, loadConfig } from "../src/config/index.ts";
import { toolText } from "../src/tool/text.ts";

// Windows 检出默认 core.autocrlf=true，文件到手是 CRLF —— 解析前先归一
const read = (name: string): string =>
	readFileSync(new URL(`../${name}`, import.meta.url), "utf-8").replaceAll(
		"\r\n",
		"\n",
	);

/** 去掉行尾 // 注释：字符串里的 // 不算。 */
function stripComments(source: string): string {
	return source
		.split("\n")
		.map((line) => {
			let inString = false;
			for (let i = 0; i < line.length; i += 1) {
				const char = line[i];
				if (inString) {
					if (char === "\\") i += 1;
					else if (char === '"') inString = false;
				} else if (char === '"') inString = true;
				else if (char === "/" && line[i + 1] === "/") return line.slice(0, i);
			}
			return line;
		})
		.join("\n");
}

function sample(doc: string, label: string): Record<string, unknown> {
	const block = /```jsonc\n([\s\S]*?)```/.exec(doc)?.[1];
	if (block === undefined) throw new Error(`${label} 里没找到 jsonc 代码块`);
	const parsed: unknown = JSON.parse(stripComments(block));
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
		throw new Error(`${label} 的配置示例不是对象`);
	return parsed as Record<string, unknown>;
}

const ZH = sample(read("README.zh-CN.md"), "README.zh-CN.md");
const EN = sample(read("README.md"), "README.md");
const DEFAULTS: Config = loadConfig(
	join(tmpdir(), "pi-herdr-docs-test-does-not-exist"),
);

describe("配置文档与默认值对账", () => {
	it("中英两版示例解析出同一个对象", () => {
		expect(EN).toEqual(ZH);
	});

	it("示例的键正好是 CONFIG_KEYS，不多不少", () => {
		expect(Object.keys(ZH).sort()).toEqual([...CONFIG_KEYS].sort());
	});

	it("示例的值逐字等于 loadConfig 的默认值", () => {
		for (const key of CONFIG_KEYS) {
			// guidance 在示例里逐字段写全内置文案，由下一个用例单独对账
			if (key === "guidance") continue;
			expect(ZH[key], key).toEqual(DEFAULTS[key]);
		}
	});

	it("写全的 guidance 原样通过校验，键是固定的工具 id", () => {
		const dir = mkdtempSync(join(tmpdir(), "pi-herdr-docs-"));
		try {
			const pkgDir = join(dir, "pi-herdr-subagents-lite");
			mkdirSync(pkgDir, { recursive: true });
			writeFileSync(join(pkgDir, "config.json"), JSON.stringify(ZH), "utf-8");
			const parsed = loadConfig(dir);
			expect(parsed.guidance).toEqual(ZH.guidance);
			expect(toolText(parsed)).toEqual(toolText(DEFAULTS));
			const face = (config: Config) => {
				const { description, promptSnippet, promptGuidelines } =
					createRequestInputTool({
						runDir: dir,
						guidance: config.guidance.request_input,
					});
				return { description, promptSnippet, promptGuidelines };
			};
			expect(face(parsed)).toEqual(face(DEFAULTS));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
