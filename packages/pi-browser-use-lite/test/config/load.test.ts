import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import {
	DEFAULTS,
	loadConfig,
	type ResolvedConfig,
	TOOL_IDS,
} from "../../src/config/index.ts";

const CONFIG_FILE = join("pi-browser-use-lite", "config.json");

function withAgentDir<T>(
	text: string | undefined,
	read: (agentDir: string) => T,
): T {
	const agentDir = mkdtempSync(join(tmpdir(), "pi-browser-config-"));
	if (text !== undefined) {
		const target = join(agentDir, CONFIG_FILE);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, text);
	}
	try {
		return read(agentDir);
	} finally {
		rmSync(agentDir, { recursive: true, force: true });
	}
}

function readConfig(value: unknown): ResolvedConfig {
	return withAgentDir(JSON.stringify(value), (agentDir) =>
		loadConfig(agentDir),
	);
}

it("AC2: 文件缺失时 13 个标量取默认值，工具全开", () => {
	let root = "";
	const config = withAgentDir(undefined, (agentDir) => {
		root = agentDir;
		return loadConfig(agentDir);
	});
	expect(config).toStrictEqual({
		...DEFAULTS,
		screenshot: {
			...DEFAULTS.screenshot,
			dir: join(root, "pi-browser-use-lite", "screenshots"),
		},
		tools: {
			chrome_act: { enabled: true },
			chrome_see: { enabled: true },
			chrome_tab: { enabled: true },
			chrome_vision: { enabled: true },
			chrome_cdp: { enabled: true },
		},
	});
	expect(config.bridge.port).toBe(17_318);
	expect(config.screenshot.dir).toBe(
		join(root, "pi-browser-use-lite", "screenshots"),
	);
	expect(config.screenshot.format).toBe("png");
	for (const id of TOOL_IDS) {
		expect(config.tools[id]).toStrictEqual({ enabled: true });
	}
});

it("AC3: screenshot.dir 写空串报错，不当成默认目录", () => {
	expect(() => readConfig({ screenshot: { dir: "" } })).toThrowError(
		"screenshot.dir",
	);
});

it("AC2: 13 个标量逐项等于 schema 默认值", () => {
	let root = "";
	const config = withAgentDir(JSON.stringify({}), (agentDir) => {
		root = agentDir;
		return loadConfig(agentDir);
	});
	expect({
		bridge: config.bridge.port,
		authorizeOnStart: config.policy.authorizeOnStart,
		closeOwnTabsOnExit: config.policy.closeOwnTabsOnExit,
		dragSteps: config.input.dragSteps,
		scrollSteps: config.input.scrollSteps,
		navigateTimeoutMs: config.timing.navigateTimeoutMs,
		maxElements: config.output.maxElements,
		refsChars: config.output.refsChars,
		textChars: config.output.textChars,
		evalChars: config.output.evalChars,
		dir: config.screenshot.dir,
		format: config.screenshot.format,
		keepNewest: config.screenshot.keepNewest,
	}).toStrictEqual({
		bridge: DEFAULTS.bridge.port,
		authorizeOnStart: DEFAULTS.policy.authorizeOnStart,
		closeOwnTabsOnExit: DEFAULTS.policy.closeOwnTabsOnExit,
		dragSteps: DEFAULTS.input.dragSteps,
		scrollSteps: DEFAULTS.input.scrollSteps,
		navigateTimeoutMs: DEFAULTS.timing.navigateTimeoutMs,
		maxElements: DEFAULTS.output.maxElements,
		refsChars: DEFAULTS.output.refsChars,
		textChars: DEFAULTS.output.textChars,
		evalChars: DEFAULTS.output.evalChars,
		dir: join(root, "pi-browser-use-lite", "screenshots"),
		format: DEFAULTS.screenshot.format,
		keepNewest: DEFAULTS.screenshot.keepNewest,
	});
});

it("output.refsChars 与 output.evalChars 越界时 clamp 到区间边界", () => {
	expect(readConfig({ output: { refsChars: 10 } }).output.refsChars).toBe(500);
	expect(readConfig({ output: { refsChars: 99_999 } }).output.refsChars).toBe(
		32_000,
	);
	expect(readConfig({ output: { evalChars: 10 } }).output.evalChars).toBe(200);
	expect(readConfig({ output: { evalChars: 99_999 } }).output.evalChars).toBe(
		32_000,
	);
});

it("AC4: port 越界 clamp 到 65535，合法值保留", () => {
	expect(readConfig({ bridge: { port: 99_999 } }).bridge.port).toBe(65_535);
	expect(readConfig({ bridge: { port: 8_080 } }).bridge.port).toBe(8_080);
	expect(readConfig({ bridge: { port: 0 } }).bridge.port).toBe(1);
});

it("AC5: 非法 screenshot.format 回退默认值，合法值保留", () => {
	expect(readConfig({ screenshot: { format: "webp" } }).screenshot.format).toBe(
		"png",
	);
	expect(readConfig({ screenshot: { format: "jpeg" } }).screenshot.format).toBe(
		"jpeg",
	);
});

it("非字符串的 screenshot.format 是类型错误，抛错并带字段路径", () => {
	expect(() => readConfig({ screenshot: { format: 5 } })).toThrowError(
		"screenshot.format",
	);
});

it("AC6: 5 个工具全关时抛错，消息含 tools", () => {
	const tools = Object.fromEntries(
		TOOL_IDS.map((id) => [id, { enabled: false }]),
	);
	expect(() => readConfig({ tools })).toThrowError("tools");
});

it("旧版的工具改名和文案覆盖不再接受，报错指出字段", () => {
	expect(() =>
		readConfig({ tools: { chrome_act: { name: "act" } } }),
	).toThrowError("tools.chrome_act.name: unknown key");
	expect(() => readConfig({ guidance: {} })).toThrowError(
		"guidance: unknown key",
	);
});

it("AC12: 顶层 prompt 现在是未知键", () => {
	expect(() => readConfig({ prompt: { guidelines: ["a"] } })).toThrowError(
		"prompt: unknown key",
	);
});

it("AC14: screenshot 未知字段抛错，消息含 screenshot.retentionDays", () => {
	expect(() => readConfig({ screenshot: { retentionDays: 7 } })).toThrowError(
		"screenshot.retentionDays",
	);
});

it("AC3: JSON 损坏时抛错，消息含文件路径", () => {
	withAgentDir("{oops", (agentDir) => {
		const expected = join(agentDir, CONFIG_FILE);
		expect(() => loadConfig(agentDir)).toThrowError(expected);
	});
});
