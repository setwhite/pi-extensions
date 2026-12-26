/**
 * README 的配置示例要能被真实校验器（buildConfig）接受，且示例里的值与默认值一致。
 * 示例一旦过期，用户照抄就会报 unknown key 或读到错的默认值。
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Raw } from "../src/config/index.ts";
import {
	DEFAULT_EXTRACTORS,
	DEFAULT_HANDLER_COMMAND,
	DEFAULT_HANDLER_MAX_CHARS,
	DEFAULT_HANDLER_TIMEOUT_MS,
	DEFAULT_MAX_CHARS_PER_PAGE,
	DEFAULT_MAX_RESULTS,
	DEFAULT_MAX_RESULTS_LIMIT,
	DEFAULT_MIN_CHARS,
	DEFAULT_PROVIDER,
	DEFAULT_REDDIT_BASE_URL,
	DEFAULT_TIMEOUT_MS,
	DEFAULT_USER_AGENT,
} from "../src/config/index.ts";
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

/** apiKeys 与 guidance 是占位示例（中文版连 key 都写成「你的key」），只比结构不比字面值。 */
const withoutSamples = (raw: Raw): Raw => {
	const { apiKeys: _keys, guidance: _guidance, ...rest } = raw;
	return rest;
};

const documentedKeys = (raw: Raw, section: string): string[] => {
	const block = raw[section];
	return block === null || typeof block !== "object"
		? []
		: Object.keys(block).sort();
};

describe("配置文档与校验器对账", () => {
	it("中英两版示例除占位值外解析出同一个对象", () => {
		expect(withoutSamples(EN)).toEqual(withoutSamples(ZH));
	});

	it("中英两版列出同一批 apiKeys 与 guidance 工具", () => {
		expect(documentedKeys(EN, "apiKeys")).toEqual(
			documentedKeys(ZH, "apiKeys"),
		);
		expect(documentedKeys(EN, "guidance")).toEqual(
			documentedKeys(ZH, "guidance"),
		);
	});

	it("示例能原样通过校验：没有未知键、没有非法值", () => {
		const errors: string[] = [];
		buildConfig(ZH, {}, errors);
		buildConfig(EN, {}, errors);
		expect(errors).toEqual([]);
	});

	it("示例里的值与 schema 的默认常量一致", () => {
		const errors: string[] = [];
		const resolved = buildConfig(ZH, {}, errors);
		const defaults = buildConfig({}, {}, errors);
		expect(errors).toEqual([]);
		expect(ZH.tools).toEqual(defaults.tools);
		expect(ZH.handlers).toMatchObject({
			github: { enabled: defaults.handlers.github.enabled },
			reddit: { enabled: defaults.handlers.reddit.enabled },
		});
		expect(resolved).toMatchObject({
			provider: DEFAULT_PROVIDER,
			timeoutMs: DEFAULT_TIMEOUT_MS,
			userAgent: DEFAULT_USER_AGENT,
			activation: "eager",
			context: {
				maxInlineChars: null,
				maxInlineLines: null,
				spillToFile: true,
			},
			search: {
				defaultMaxResults: DEFAULT_MAX_RESULTS,
				maxResultsLimit: DEFAULT_MAX_RESULTS_LIMIT,
			},
			fetch: {
				extractors: DEFAULT_EXTRACTORS,
				minChars: DEFAULT_MIN_CHARS,
				allowRaw: false,
				maxCharsPerPage: DEFAULT_MAX_CHARS_PER_PAGE,
			},
			handlers: {
				github: {
					command: DEFAULT_HANDLER_COMMAND,
					timeoutMs: DEFAULT_HANDLER_TIMEOUT_MS,
					maxChars: DEFAULT_HANDLER_MAX_CHARS,
				},
				reddit: { baseUrl: DEFAULT_REDDIT_BASE_URL },
			},
		});
	});
});
