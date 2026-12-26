/**
 * README 的配置示例要能被真实校验器（buildConfig）接受，且示例里的值与 DEFAULTS 一致。
 * 示例一旦过期，用户照抄就会报 unknown key 或读到错的默认值。
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULTS, type Raw, TOOL_IDS } from "../src/config/schema.ts";
import { buildConfig } from "../src/config/validate.ts";
import { commands } from "../src/tools/browser/steps.ts";
import { MAX_CALLS, MAX_TURNS, TASK_TIMEOUT_MS } from "./e2e/policy.ts";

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

const ZH = read("README.zh-CN.md");
const EN = read("README.md");
const ZH_SAMPLE = sample(ZH, "README.zh-CN.md");
const EN_SAMPLE = sample(EN, "README.md");

const AGENT_DIR = "/tmp/pi-browser-docs-test";

/** 示例只列 DEFAULTS 里的键；screenshot.dir 跟着 agent 目录走，不写。 */
const EXPECTED: Raw = {
	bridge: DEFAULTS.bridge,
	policy: DEFAULTS.policy,
	input: DEFAULTS.input,
	timing: DEFAULTS.timing,
	output: DEFAULTS.output,
	screenshot: {
		format: DEFAULTS.screenshot.format,
		keepNewest: DEFAULTS.screenshot.keepNewest,
	},
	tools: Object.fromEntries(TOOL_IDS.map((id) => [id, { enabled: true }])),
};

describe("配置文档与校验器对账", () => {
	it("示例的键正好是默认配置的键，值逐字一致", () => {
		const leaves = leafPaths(EXPECTED).sort();
		expect(leafPaths(ZH_SAMPLE).sort()).toEqual(leaves);

		for (const path of leaves) {
			expect(atPath(ZH_SAMPLE, path), path).toEqual(atPath(EXPECTED, path));
		}
	});

	it("中英两版示例解析出同一个对象", () => {
		expect(EN_SAMPLE).toEqual(ZH_SAMPLE);
	});

	it("示例能原样通过校验，解析结果就是默认值且工具全开", () => {
		const errors: string[] = [];
		const resolved = buildConfig(ZH_SAMPLE, AGENT_DIR, errors);
		expect(errors).toEqual([]);
		expect(resolved).toMatchObject({
			bridge: DEFAULTS.bridge,
			policy: DEFAULTS.policy,
			input: DEFAULTS.input,
			timing: DEFAULTS.timing,
			output: DEFAULTS.output,
			screenshot: {
				dir: join(AGENT_DIR, "pi-browser-use-lite", "screenshots"),
				format: DEFAULTS.screenshot.format,
				keepNewest: DEFAULTS.screenshot.keepNewest,
			},
		});
		for (const id of TOOL_IDS) {
			expect(resolved.tools[id], id).toEqual({ enabled: true, name: id });
		}
	});

	it("手动测试限额与 E2E 策略一致", () => {
		for (const doc of [EN, ZH]) {
			expect(doc).toContain("Vivaldi");
			expect(doc).toContain("pnpm test:e2e --public");
			expect(doc).toContain(".tmp/browser-e2e-*/");
		}
		const seconds = TASK_TIMEOUT_MS / 1000;
		expect(EN).toContain(
			`Each allows ${seconds} seconds of model/tool work, ${MAX_TURNS} model responses and ${MAX_CALLS} calls.`,
		);
		expect(ZH).toContain(
			`每项模型和工具执行限时 ${seconds} 秒，最多 ${MAX_TURNS} 次模型响应、${MAX_CALLS} 次工具调用。`,
		);
	});

	it("示例注释里的分组步骤与 steps.ts 的 commands 一致", () => {
		const expected = new Map<string, string[]>();
		for (const [verb, [id]] of Object.entries(commands)) {
			expected.set(id, [...(expected.get(id) ?? []), verb]);
		}
		for (const [label, doc] of [
			["README.md", EN],
			["README.zh-CN.md", ZH],
		] as const) {
			const block = /```jsonc\n([\s\S]*?)```/.exec(doc)?.[1] ?? "";
			for (const id of TOOL_IDS) {
				expect(block, `${label} 缺 ${id}`).toContain(`"${id}"`);
			}
			const documented = new Map<string, string[]>();
			for (const [, id, verbs] of block.matchAll(
				/^\s*\/\/\s+(chrome_[a-z]+): (.+)$/gm,
			)) {
				if (id === undefined || verbs === undefined) continue;
				documented.set(id, verbs.trim().split(/\s+/));
			}
			expect([...documented.keys()].sort(), label).toEqual(
				[...expected.keys()].sort(),
			);
			for (const [id, verbs] of expected) {
				expect(documented.get(id), `${label} ${id}`).toEqual(verbs);
			}
		}
	});
});
