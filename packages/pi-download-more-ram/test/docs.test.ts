import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/config/index.ts";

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
			for (let index = 0; index < line.length; index += 1) {
				const char = line[index];
				if (inString) {
					if (char === "\\") index += 1;
					else if (char === '"') inString = false;
				} else if (char === '"') {
					inString = true;
				} else if (char === "/" && line[index + 1] === "/") {
					return line.slice(0, index);
				}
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

const EN_SAMPLE = sample(read("README.md"), "README.md");
const ZH_SAMPLE = sample(read("README.zh-CN.md"), "README.zh-CN.md");

describe("README 的配置示例与 DEFAULTS 对账", () => {
	it("中英两版示例解析出同一个对象", () => {
		expect(EN_SAMPLE).toEqual(ZH_SAMPLE);
	});

	it("示例的字段与默认值逐字等于 DEFAULTS", () => {
		expect(EN_SAMPLE).toEqual(DEFAULTS);
	});
});
