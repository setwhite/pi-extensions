import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/config/index.ts";
import { parseConfig } from "../src/config/schema.ts";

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

/** 文档里全部 jsonc 配置块。多个块就要每个都对得上 DEFAULTS，藏一个冲突块会红。 */
function blocks(doc: string): string[] {
	return [...doc.matchAll(/```jsonc\n([\s\S]*?)```/g)].map(
		(match) => match[1] ?? "",
	);
}

/**
 * 用产品自己的严格解析器读配置块：重复键、未知字段、类型错都会抛，
 * 不会像 JSON.parse 那样把重复键静默折叠掉。
 */
function strict(name: string, block: string): Record<string, unknown> {
	return parseConfig(stripComments(block), name) as unknown as Record<
		string,
		unknown
	>;
}

/** 原样解析：严格解析会补默认值，缺字段只有这一条能看出来。 */
function plain(block: string): Record<string, unknown> {
	const value: unknown = JSON.parse(stripComments(block));
	if (value === null || typeof value !== "object" || Array.isArray(value))
		throw new Error("配置示例不是对象");
	return value as Record<string, unknown>;
}

const DOCS = ["README.md", "README.zh-CN.md"];

/** 一份文档里的全部配置块，两种解析都留着。 */
function samples(name: string) {
	return blocks(read(name)).map((block) => ({
		strict: strict(name, block),
		plain: plain(block),
	}));
}

describe("README 的配置示例与 DEFAULTS 对账", () => {
	it("ships at least one config block in both languages", () => {
		expect(blocks(read("README.md")).length).toBeGreaterThan(0);
		expect(blocks(read("README.zh-CN.md")).length).toBeGreaterThan(0);
	});

	it("parses every block strictly, with no duplicate or unknown field", () => {
		for (const name of DOCS) {
			for (const sample of samples(name))
				expect(sample.strict, name).toEqual(DEFAULTS);
		}
	});

	it("lists every default field in the raw block, not just the ones it fills", () => {
		for (const name of DOCS) {
			for (const sample of samples(name))
				expect(sample.plain, name).toEqual(DEFAULTS);
		}
	});

	it("would catch a block that repeats a field", () => {
		expect(() =>
			parseConfig(
				'{ "hotZone": { "maxTokens": 64000, "maxTokens": 1 } }',
				"probe",
			),
		).toThrow(/hotZone\.maxTokens: duplicate field/);
	});
});
