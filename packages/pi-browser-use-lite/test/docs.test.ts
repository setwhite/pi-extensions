/**
 * README 的配置示例要能被真实校验器（buildConfig）接受，且示例里的值与 DEFAULTS 一致。
 * 示例一旦过期，用户照抄就会报 unknown key 或读到错的默认值。
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS, type Raw } from "../src/config/schema.ts";
import { buildConfig } from "../src/config/validate.ts";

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

function sample(doc: string, label: string): Raw {
	const block = /```jsonc\n([\s\S]*?)```/.exec(doc)?.[1];
	if (block === undefined) throw new Error(`${label} 里没找到 jsonc 代码块`);
	const parsed: unknown = JSON.parse(stripComments(block));
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
		throw new Error(`${label} 的配置示例不是对象`);
	return parsed as Raw;
}

const ZH = sample(read("README.zh-CN.md"), "README.zh-CN.md");
const EN = sample(read("README.md"), "README.md");

/** 示例里的 agent 目录是占位路径，落到 resolved 里的 screenshot.dir 不参与比对。 */
const AGENT_DIR = "/tmp/pi-browser-docs-test";

/** guidance 是给人看的示例文案，中英两版各自用母语写；只比结构不比字面值。 */
const withoutGuidance = (raw: Raw): Raw => {
	const { guidance: _guidance, ...rest } = raw;
	return rest;
};

const guidanceKeys = (raw: Raw, tool: string): string[] | undefined => {
	const guidance = raw.guidance;
	if (guidance === null || typeof guidance !== "object") return undefined;
	const entry = (guidance as Record<string, unknown>)[tool];
	return entry === null || typeof entry !== "object" || Array.isArray(entry)
		? []
		: Object.keys(entry).sort();
};

describe("配置文档与校验器对账", () => {
	it("中英两版示例除 guidance 文案外解析出同一个对象", () => {
		expect(withoutGuidance(EN)).toEqual(withoutGuidance(ZH));
	});

	it("中英两版给同一批工具、同一批键写 guidance", () => {
		const tools = (raw: Raw): string[] =>
			Object.keys(raw.guidance ?? {}).sort();
		expect(tools(EN)).toEqual(tools(ZH));
		for (const tool of tools(ZH)) {
			expect(guidanceKeys(EN, tool)).toEqual(guidanceKeys(ZH, tool));
		}
	});

	it("示例能原样通过校验：没有未知键、没有非法值", () => {
		const errors: string[] = [];
		buildConfig(ZH, AGENT_DIR, errors);
		expect(errors).toEqual([]);
	});

	it("示例里的值与 DEFAULTS 一致", () => {
		const errors: string[] = [];
		const resolved = buildConfig(ZH, AGENT_DIR, errors);
		expect(resolved).toMatchObject({
			bridge: DEFAULTS.bridge,
			policy: DEFAULTS.policy,
			input: DEFAULTS.input,
			timing: DEFAULTS.timing,
			output: DEFAULTS.output,
			screenshot: {
				format: DEFAULTS.screenshot.format,
				keepNewest: DEFAULTS.screenshot.keepNewest,
			},
		});
	});
});
