import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildConfig } from "../src/config/build.ts";
import { DEFAULTS } from "../src/config/index.ts";

// Windows 检出默认 core.autocrlf=true，文件到手是 CRLF —— 解析前先归一
const read = (name: string): string =>
	readFileSync(new URL(`../${name}`, import.meta.url), "utf-8").replaceAll(
		"\r\n",
		"\n",
	);

const ZH = read("README.zh-CN.md");
const EN = read("README.md");

/** 字符串里的 `//` 不算。 */
function stripComments(source: string): string {
	const out: string[] = [];
	for (const line of source.split("\n")) {
		let inString = false;
		let cut = line.length;
		for (let i = 0; i < line.length; i += 1) {
			const char = line[i];
			if (inString) {
				if (char === "\\") i += 1;
				else if (char === '"') inString = false;
			} else if (char === '"') inString = true;
			else if (char === "/" && line[i + 1] === "/") {
				cut = i;
				break;
			}
		}
		out.push(line.slice(0, cut));
	}
	return out.join("\n");
}

function sample(doc: string, label: string): unknown {
	const block = /```jsonc\n([\s\S]*?)```/.exec(doc)?.[1];
	if (block === undefined) throw new Error(`${label} 里没找到 jsonc 代码块`);
	return JSON.parse(stripComments(block));
}

const ZH_SAMPLE = sample(ZH, "README.zh-CN.md");
const EN_SAMPLE = sample(EN, "README.md");

describe("README 的配置示例与 config.ts 对账", () => {
	it("完整示例通过实际解析，所有字段与默认值一致", () => {
		const errors: string[] = [];
		const resolved = buildConfig(ZH_SAMPLE, errors);
		expect(errors).toEqual([]);
		expect(ZH_SAMPLE).toStrictEqual(DEFAULTS);
		expect(resolved).toStrictEqual(DEFAULTS);
	});

	it("英文 README 的示例与中文解析出同一个对象", () => {
		expect(EN_SAMPLE).toEqual(ZH_SAMPLE);
	});

	it("两版配置块都写清 width 的百分比上限与 shortcut 的取值", () => {
		for (const [label, doc] of [
			["README.md", EN],
			["README.zh-CN.md", ZH],
		] as const) {
			const block = /```jsonc\n([\s\S]*?)```/.exec(doc)?.[1] ?? "";
			expect(block, label).toMatch(/"width".*100%/);
			expect(block, label).toMatch(/"toggle".*off/);
		}
	});
});
