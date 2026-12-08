import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	agentDir,
	configFile,
	dataDir,
	loadConfig,
} from "../../src/config/index.ts";

const temps: string[] = [];

/** 每个用例一个真临时目录，跑完全部删掉：系统临时目录零残留。 */
function agentDirectory(content?: string): string {
	const directory = mkdtempSync(join(tmpdir(), "pi-download-more-ram-config-"));
	temps.push(directory);
	if (content !== undefined) {
		mkdirSync(dataDir(directory), { recursive: true });
		writeFileSync(configFile(directory), content);
	}
	return directory;
}

afterEach(() => {
	for (const directory of temps.splice(0))
		rmSync(directory, { recursive: true, force: true });
});

/** 断言这份内容读不出来，并把错误消息交回给调用方查字段路径。 */
function invalidMessage(content: string): string {
	const directory = agentDirectory(content);
	let message = "";
	try {
		loadConfig(directory);
	} catch (error) {
		message = (error as Error).message;
	}
	expect(message, "loadConfig should reject this file").toContain(
		configFile(directory),
	);
	return message;
}

describe("loadConfig", () => {
	it("falls back to the documented defaults when the file is missing", () => {
		expect(loadConfig(agentDirectory())).toEqual({
			watermark: { tokens: 128000, smallWindowReserveTokens: 16384 },
			hotZone: {
				minTokens: 16000,
				minTurns: 4,
				maxTokens: 64000,
				toolOutputOffloadTokens: 8000,
			},
			summarizer: {
				toolMode: "llm",
				phaseMode: "llm",
				models: [],
				retries: 1,
				timeoutMs: 120000,
				cooldownMs: 300000,
				maxConsecutiveFailures: 3,
				chunkMaxTokens: 24000,
			},
			prewarm: {
				enabled: true,
				bigToolTokens: 8000,
				phaseMinTokens: 16000,
				maxConcurrency: 2,
			},
			storage: { pageRetentionMs: 2592000000 },
			guidance: {
				archiveNotice:
					"Archived session history; raw pages are on disk. If this conflicts with workspace files or project rules, follow the files and rules.",
				referenceTemplate: "When checking {topic}, read {path}",
				includeGitStatus: true,
			},
		});
	});

	it("keeps valid overrides and fills the missing fields", () => {
		const directory = agentDirectory(
			JSON.stringify({
				watermark: { tokens: 64000 },
				summarizer: {
					toolMode: "programmatic",
					models: ["anthropic/claude", "openai/gpt"],
					reasoning: "high",
					timeoutMs: 5000,
				},
				prewarm: { enabled: false, maxConcurrency: 4 },
				guidance: { includeGitStatus: false },
			}),
		);
		const config = loadConfig(directory);

		expect(config.watermark).toEqual({
			tokens: 64000,
			smallWindowReserveTokens: 16384,
		});
		expect(config.summarizer).toEqual({
			toolMode: "programmatic",
			phaseMode: "llm",
			models: ["anthropic/claude", "openai/gpt"],
			reasoning: "high",
			retries: 1,
			timeoutMs: 5000,
			cooldownMs: 300000,
			maxConsecutiveFailures: 3,
			chunkMaxTokens: 24000,
		});
		expect(config.prewarm).toEqual({
			enabled: false,
			bigToolTokens: 8000,
			phaseMinTokens: 16000,
			maxConcurrency: 4,
		});
		expect(config.storage.pageRetentionMs).toBe(2592000000);
		expect(config.guidance.includeGitStatus).toBe(false);
	});

	it("accepts pageRetentionMs 0, which turns pruning off", () => {
		expect(
			loadConfig(agentDirectory('{ "storage": { "pageRetentionMs": 0 } }'))
				.storage.pageRetentionMs,
		).toBe(0);
	});

	it("rejects a comment", () => {
		expect(
			invalidMessage('{\n  // defaults\n  "watermark": { "tokens": 1000 }\n}'),
		).toMatch(/expected a property name/);
	});

	it("rejects a trailing comma", () => {
		expect(invalidMessage('{ "summarizer": { "models": ["a",] } }')).toMatch(
			/expected a JSON value/,
		);
	});

	it("rejects a duplicate key with its field path", () => {
		expect(
			invalidMessage('{ "summarizer": { "models": ["a"], "models": ["b"] } }'),
		).toContain("summarizer.models: duplicate field");
	});

	it("rejects an unknown field with its field path", () => {
		expect(invalidMessage('{ "summarizer": { "model": "x" } }')).toContain(
			"summarizer.model: unknown field",
		);
	});

	it("rejects a wrong type", () => {
		expect(invalidMessage('{ "watermark": { "tokens": "128k" } }')).toContain(
			"watermark.tokens: expected an integer",
		);
	});

	it("rejects a negative number", () => {
		expect(
			invalidMessage('{ "storage": { "pageRetentionMs": -1 } }'),
		).toContain("storage.pageRetentionMs: expected a non-negative integer");
	});

	it("requires the four zero-intolerant numbers to be positive", () => {
		for (const [field, content] of [
			["watermark.tokens", '{ "watermark": { "tokens": 0 } }'],
			["summarizer.timeoutMs", '{ "summarizer": { "timeoutMs": 0 } }'],
			[
				"summarizer.chunkMaxTokens",
				'{ "summarizer": { "chunkMaxTokens": 0 } }',
			],
			["prewarm.maxConcurrency", '{ "prewarm": { "maxConcurrency": 0 } }'],
		] as const) {
			expect(invalidMessage(content)).toContain(
				`${field}: expected an integer >= 1`,
			);
		}
	});

	it("rejects a mode outside llm and programmatic", () => {
		expect(
			invalidMessage('{ "summarizer": { "toolMode": "auto" } }'),
		).toContain('summarizer.toolMode: expected "llm" or "programmatic"');
	});

	it("rejects a model that is not a non-empty string", () => {
		expect(invalidMessage('{ "summarizer": { "models": [""] } }')).toContain(
			"summarizer.models[0]: expected a non-empty string",
		);
	});

	it("rejects a model id with leading or trailing spaces", () => {
		expect(invalidMessage('{ "summarizer": { "models": [" a"] } }')).toContain(
			"summarizer.models[0]: expected a model id without leading or trailing spaces",
		);
		expect(invalidMessage('{ "summarizer": { "models": ["a "] } }')).toContain(
			"summarizer.models[0]: expected a model id without leading or trailing spaces",
		);
	});

	it("accepts every pi thinking level for the background model", () => {
		for (const level of [
			"off",
			"minimal",
			"low",
			"medium",
			"high",
			"xhigh",
			"max",
		]) {
			const directory = agentDirectory(
				JSON.stringify({ summarizer: { reasoning: level } }),
			);
			expect(loadConfig(directory).summarizer.reasoning, level).toBe(level);
		}
	});

	it("rejects a reasoning value that is not a pi thinking level", () => {
		for (const value of ['""', '"   "', '"high "', '"HIGH"', '"ultra"', "3"]) {
			expect(
				invalidMessage(`{ "summarizer": { "reasoning": ${value} } }`),
				value,
			).toContain(
				'summarizer.reasoning: expected "off", "minimal", "low", "medium", "high", "xhigh" or "max"',
			);
		}
	});

	it("rejects a duplicate model", () => {
		expect(
			invalidMessage('{ "summarizer": { "models": ["a", "a"] } }'),
		).toContain('summarizer.models[1]: duplicate model "a"');
	});

	it("requires both placeholders in referenceTemplate", () => {
		expect(
			invalidMessage(
				'{ "guidance": { "referenceTemplate": "read the page" } }',
			),
		).toMatch(
			/guidance\.referenceTemplate: must contain \{topic\}[\s\S]*guidance\.referenceTemplate: must contain \{path\}/,
		);
	});

	it("reports every fault in one pass, in schema order", () => {
		const message = invalidMessage(
			JSON.stringify({
				guidance: { referenceTemplate: "When checking {topic}" },
				storage: { pageRetentionMs: -1 },
				summarizer: {
					model: "x",
					toolMode: "auto",
					phaseMode: "auto",
					models: ["a", "a"],
				},
				watermark: { tokens: "128k" },
			}),
		);

		expect(
			message
				.split("\n")
				.slice(1)
				.map((line) => line.trim().split(": ")[0]),
		).toEqual([
			"watermark.tokens",
			"summarizer.model",
			"summarizer.toolMode",
			"summarizer.phaseMode",
			"summarizer.models[1]",
			"storage.pageRetentionMs",
			"guidance.referenceTemplate",
		]);
	});

	it("never writes the file back, valid or broken", () => {
		for (const content of [
			'{ "watermark": { "tokens": 64000 } }',
			'{ "watermark": { "tokens": "128k" } }',
		]) {
			const directory = agentDirectory(content);
			try {
				loadConfig(directory);
			} catch {
				// 坏配置照抛，文件内容才是这里要看的。
			}
			expect(readFileSync(configFile(directory), "utf8"), content).toBe(
				content,
			);
		}
	});

	it("returns a fresh copy of the defaults, not the shared constant", () => {
		const config = loadConfig(agentDirectory());
		config.summarizer.models.push("poison");

		expect(loadConfig(agentDirectory()).summarizer.models).toEqual([]);
	});
});

describe("agentDir", () => {
	it("falls back to ~/.pi/agent for a missing or empty value", () => {
		expect(agentDir(undefined, "/home/u")).toBe(
			join("/home/u", ".pi", "agent"),
		);
		expect(agentDir("", "/home/u")).toBe(join("/home/u", ".pi", "agent"));
	});

	it("uses the configured value when it is set", () => {
		expect(agentDir(join("/tmp", "agent"), "/home/u")).toBe(
			join("/tmp", "agent"),
		);
	});

	it("keeps the config file under the package directory", () => {
		expect(configFile("/agent")).toBe(
			join("/agent", "pi-download-more-ram", "config.json"),
		);
	});
});
