import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig, resolveConfigPath } from "../../src/config/index.ts";

const temps: string[] = [];

function configPath(content?: string): string {
	const directory = mkdtempSync(join(tmpdir(), "pi-demand-compact-config-"));
	temps.push(directory);
	const path = join(directory, "config.json");
	if (content !== undefined) writeFileSync(path, content);
	return path;
}

function invalidMessage(content: string): string {
	try {
		loadConfig({ configPath: configPath(content) });
	} catch (error) {
		return (error as Error).message;
	}
	throw new Error("loadConfig should reject this file");
}

afterEach(() => {
	for (const directory of temps.splice(0))
		rmSync(directory, { recursive: true, force: true });
});

describe("loadConfig", () => {
	it("falls back to the documented defaults when the file is missing", () => {
		expect(loadConfig({ configPath: configPath() })).toEqual({
			watermark: { tokens: 131_072, reserveTokens: 16_384, enabled: true },
			hotZone: { tokens: 16_384 },
			tools: {
				enabled: true,
				maxOutputTokens: 4_096,
				maxInputTokens: 4_096,
				excludeTools: [],
			},
			pages: {
				minTokens: 4_096,
				maxTokens: 16_384,
				maxBytes: 49_152,
				maxLines: 1_900,
				splitByUserTurn: true,
				stripThinking: true,
				dir: "",
				retentionDays: 0,
			},
			index: {
				recentUserTokens: 1_024,
				recentUserTotalTokens: 4_096,
				memoryTokens: 1_024,
				budgetTokens: 8_192,
				maxAnchorChars: 40,
				maxPointerChars: 60,
			},
			prewarm: {
				waitMs: 30_000,
			},
			compaction: {
				takeoverAuto: true,
				takeoverManual: true,
				reopenAutoOnManual: true,
			},
			prompt: {
				prewarm: expect.stringContaining("bounds"),
				memory: expect.stringContaining("Newer messages"),
				pagesHeader: expect.stringContaining("Only if evidence is missing"),
				pointer: "`{path}` {topic}",
				pageHeading: "# {id}",
				taskLine: "task: {task}",
				archived: "When checking {about}, read `{path}`",
				toolInputArchived: "When checking {about}, read `{path}`",
			},
			ui: { notices: true },
			log: { level: "warn" },
		});
	});

	it("rejects removed legacy fields with their paths", () => {
		const message = invalidMessage(
			JSON.stringify({
				prewarm: { leadTokens: 1, retries: 3, backoffMs: 50 },
				index: { carryConstraints: false },
				compaction: { maxSkips: 3 },
			}),
		);
		for (const field of [
			"index.carryConstraints",
			"prewarm.leadTokens",
			"prewarm.retries",
			"prewarm.backoffMs",
			"compaction.maxSkips",
		]) {
			expect(message).toContain(`${field}: unknown field`);
		}
	});

	it("keeps valid overrides and fills the missing fields", () => {
		const pagesDir = resolve(tmpdir(), "pages");
		const config = loadConfig({
			configPath: configPath(
				JSON.stringify({
					watermark: { tokens: 64_000 },
					pages: { dir: pagesDir, retentionDays: 7 },
					log: { level: "debug" },
					prompt: {
						prewarm: "Focus on errors.",
						memory: "Keep open questions.",
						pointer: "Check {topic} at {path}",
					},
				}),
			),
		});

		expect(config.watermark).toEqual({
			tokens: 64_000,
			reserveTokens: 16_384,
			enabled: true,
		});
		expect(config.pages).toEqual({
			minTokens: 4_096,
			maxTokens: 16_384,
			maxBytes: 49_152,
			maxLines: 1_900,
			splitByUserTurn: true,
			stripThinking: true,
			dir: pagesDir,
			retentionDays: 7,
		});
		expect(config.log.level).toBe("debug");
		expect(config.prompt.prewarm).toBe("Focus on errors.");
		expect(config.prompt.memory).toBe("Keep open questions.");
		expect(config.prompt.pointer).toBe("Check {topic} at {path}");
		expect(config.prompt.pageHeading).toBe("# {id}");
	});

	it("turns a relative pages.dir into an absolute path", () => {
		const config = loadConfig({
			configPath: configPath(JSON.stringify({ pages: { dir: "pages" } })),
		});

		expect(config.pages.dir).toBe(resolve("pages"));
	});

	it("expands a home-relative pages.dir", () => {
		const home = (dir: string): string =>
			loadConfig({ configPath: configPath(JSON.stringify({ pages: { dir } })) })
				.pages.dir;

		expect(home("~/pages")).toBe(join(homedir(), "pages"));
		expect(home("~")).toBe(homedir());
		expect(home("~\\pages")).toBe(join(homedir(), "pages"));
	});

	it("rejects another user's home prefix", () => {
		const message = invalidMessage('{ "pages": { "dir": "~bob/pages" } }');

		expect(message).toContain("pages.dir");
		expect(message).toContain('only "~", "~/..." and "~\\..."');
	});

	it("reports a bad home prefix together with other faults", () => {
		const message = invalidMessage(
			'{ "pages": { "dir": "~bob/pages" }, "hotZone": { "token": 1 } }',
		);

		expect(message).toContain("pages.dir");
		expect(message).toContain("hotZone.token");
	});

	it("rejects an unknown field with its path", () => {
		expect(invalidMessage('{ "hotZone": { "token": 1 } }')).toContain(
			"hotZone.token: unknown field",
		);
	});

	it("rejects a wrong type with its path", () => {
		expect(invalidMessage('{ "pages": { "minTokens": "16k" } }')).toContain(
			"pages.minTokens: expected an integer",
		);
	});

	it("rejects a value below the lower bound", () => {
		expect(invalidMessage('{ "index": { "maxAnchorChars": 0 } }')).toContain(
			"index.maxAnchorChars: expected an integer >= 1",
		);
	});

	it("rejects page limits above the host read ceiling", () => {
		const message = invalidMessage(
			'{ "pages": { "maxBytes": 49153, "maxLines": 1901 } }',
		);
		expect(message).toContain("pages.maxBytes");
		expect(message).toContain("pages.maxLines");
	});

	it("supports disabling manual reopen, total request memory, and manual takeover", () => {
		const config = loadConfig({
			configPath: configPath(
				'{"index":{"recentUserTotalTokens":0},"compaction":{"reopenAutoOnManual":false,"takeoverManual":false}}',
			),
		});
		expect(config.index.recentUserTotalTokens).toBe(0);
		expect(config.compaction.reopenAutoOnManual).toBe(false);
		expect(config.compaction.takeoverManual).toBe(false);
	});

	it("rejects a negative value where zero is allowed", () => {
		expect(invalidMessage('{ "prewarm": { "waitMs": -1 } }')).toContain(
			"prewarm.waitMs: expected a non-negative integer",
		);
	});

	it("rejects a log level outside the enum", () => {
		expect(invalidMessage('{ "log": { "level": "info" } }')).toContain(
			'log.level: expected "silent", "warn" or "debug"',
		);
	});

	it("rejects non-string prewarm instructions", () => {
		const message = invalidMessage('{"prompt":{"prewarm":[],"memory":false}}');
		expect(message).toContain("prompt.prewarm: expected a string");
		expect(message).toContain("prompt.memory: expected a string");
	});

	it("requires every placeholder a prompt template needs", () => {
		const message = invalidMessage(
			'{"prompt":{"pointer":"read {path}","pageHeading":"# page"}}',
		);

		expect(message).toContain("prompt.pointer: must contain {topic}");
		expect(message).toContain("prompt.pageHeading: must contain {id}");
	});

	it("reports every fault in one pass, in schema order", () => {
		const message = invalidMessage(
			JSON.stringify({
				log: { level: "info" },
				prompt: { taskLine: "task" },
				pages: { maxBytes: 0, minTokens: "x" },
				hotZone: { nope: 1 },
			}),
		);

		expect(
			message
				.split("\n")
				.slice(1)
				.map((line) => line.trim().split(": ")[0]),
		).toEqual([
			"hotZone.nope",
			"pages.minTokens",
			"pages.maxBytes",
			"prompt.taskLine",
			"log.level",
		]);
	});

	it("rejects malformed JSON", () => {
		expect(invalidMessage('{ "log": }')).toContain("<root>: invalid JSON");
	});

	it("never writes the file back", () => {
		const path = configPath('{ "log": { "level": "info" } }');
		const before = readFileSync(path, "utf8");
		try {
			loadConfig({ configPath: path });
		} catch {
			// 坏配置照抛，文件内容才是这里要看的。
		}
		expect(readFileSync(path, "utf8")).toBe(before);
	});

	it("rejects removed L1 tool keys as unknown fields", () => {
		const message = invalidMessage(
			JSON.stringify({
				hotZone: { maxToolResultTokens: 2_048 },
				tools: {
					hotZoneTokens: 16_384,
					minSavingsTokens: 65_536,
					targetTokens: 65_536,
					minSavingsRatio: 0.5,
					targetRatio: 0.5,
					editInputs: false,
				},
			}),
		);

		for (const field of [
			"hotZone.maxToolResultTokens",
			"tools.hotZoneTokens",
			"tools.minSavingsTokens",
			"tools.targetTokens",
			"tools.minSavingsRatio",
			"tools.targetRatio",
			"tools.editInputs",
		]) {
			expect(message).toContain(`${field}: unknown field`);
		}
	});

	it("validates tools, pages maxTokens, excludeTools, and ui options", () => {
		const config = loadConfig({
			configPath: configPath(
				JSON.stringify({
					tools: {
						maxOutputTokens: 8_192,
						maxInputTokens: 16_384,
						excludeTools: ["read"],
					},
					pages: {
						minTokens: 8_192,
						maxTokens: 16_384,
						splitByUserTurn: false,
					},
					ui: { notices: false },
				}),
			),
		});
		expect(config.tools.maxOutputTokens).toBe(8_192);
		expect(config.tools.maxInputTokens).toBe(16_384);
		expect(config.tools.excludeTools).toEqual(["read"]);
		expect(config.pages.splitByUserTurn).toBe(false);
		expect(config.ui.notices).toBe(false);

		expect(invalidMessage('{ "tools": { "excludeTools": [""] } }')).toContain(
			"tools.excludeTools: expected an array of non-empty strings",
		);
		expect(invalidMessage('{ "tools": { "nope": 1 } }')).toContain(
			"tools.nope: unknown field",
		);
		expect(
			invalidMessage('{ "pages": { "minTokens": 8192, "maxTokens": 4096 } }'),
		).toContain("pages.maxTokens: expected an integer >= 8192");
	});

	it("returns a fresh copy of the defaults, not the shared constant", () => {
		const path = configPath();
		const config = loadConfig({ configPath: path });
		config.watermark.tokens = 1;

		expect(loadConfig({ configPath: path }).watermark.tokens).toBe(131_072);
	});
});

describe("resolveConfigPath", () => {
	it("puts config.json under the package directory in the agent dir", () => {
		const directory = mkdtempSync(join(tmpdir(), "pi-demand-compact-agent-"));
		temps.push(directory);

		expect(resolveConfigPath({ env: { PI_CODING_AGENT_DIR: directory } })).toBe(
			join(directory, "pi-demand-compact", "config.json"),
		);
	});

	it("does not read the old package config path", () => {
		const dir = mkdtempSync(join(tmpdir(), "pi-demand-compact-agent-"));
		temps.push(dir);
		const env = { PI_CODING_AGENT_DIR: dir };
		const old = join(dir, "pi-download-more-ram");
		mkdirSync(old);
		writeFileSync(join(old, "config.json"), '{"ui":{"notices":false}}');
		expect(loadConfig({ env }).ui.notices).toBe(true);
		expect(
			loadConfig({ env, configPath: join(dir, "other.json") }).ui.notices,
		).toBe(true);
	});

	it("lets a test point at one exact file", () => {
		const directory = mkdtempSync(join(tmpdir(), "pi-demand-compact-agent-"));
		temps.push(directory);
		const path = join(directory, "custom.json");

		expect(resolveConfigPath({ configPath: path })).toBe(path);
	});
});
