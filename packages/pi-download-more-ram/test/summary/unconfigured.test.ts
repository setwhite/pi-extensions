import { describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import type {
	Complete,
	CompletionRequest,
	TranscriptMessage,
} from "../../src/summary/contract.ts";
import { createSummarizer } from "../../src/summary/index.ts";

const REPLY = `facts:
- ran pnpm test`;
const TOOL_OUTPUT: TranscriptMessage = {
	role: "tool",
	text: "$ pnpm test\nexit code 1\nsrc/summary/chunk.ts passed",
	tokens: 9000,
};
const TURNS: TranscriptMessage[] = [
	{ role: "user", text: "please fix the parser", tokens: 200 },
];

function configWith(summarizer: Partial<Config["summarizer"]> = {}): Config {
	const config = structuredClone(DEFAULTS);
	config.summarizer = { ...config.summarizer, ...summarizer };
	return config;
}

function recorder() {
	const requests: CompletionRequest[] = [];
	const complete: Complete = (request) => {
		requests.push(request);
		return Promise.resolve(REPLY);
	};
	return { complete, requests };
}

describe("admission", () => {
	it("blocks the side with no summarizer, even for a manual /compact", () => {
		const summarizer = createSummarizer({
			config: configWith({ toolMode: "llm", phaseMode: "llm", models: [] }),
			complete: recorder().complete,
			now: () => 0,
		});

		expect(summarizer.admit("tool", false)).toBe("unconfigured");
		expect(summarizer.admit("phase", true)).toBe("unconfigured");
	});

	it("admits a programmatic side without any model", () => {
		const summarizer = createSummarizer({
			config: configWith({
				toolMode: "programmatic",
				phaseMode: "llm",
				models: [],
			}),
			complete: recorder().complete,
			now: () => 0,
		});

		expect(summarizer.admit("tool", false)).toBe("allow");
		expect(summarizer.admit("phase", false)).toBe("unconfigured");
	});
});

describe("unconfigured llm side", () => {
	it("returns unconfigured on both sides when models is empty", async () => {
		const fake = recorder();
		const summarizer = createSummarizer({
			config: configWith({ toolMode: "llm", phaseMode: "llm", models: [] }),
			complete: fake.complete,
			now: () => 0,
		});
		const tool = await summarizer.summarize({
			side: "tool",
			messages: [TOOL_OUTPUT],
		});
		const phase = await summarizer.summarize({
			side: "phase",
			messages: TURNS,
		});

		expect([tool.outcome, phase.outcome]).toEqual([
			"unconfigured",
			"unconfigured",
		]);
		expect(fake.requests).toHaveLength(0);
	});

	it("names the empty setting and the side to configure", async () => {
		const summarizer = createSummarizer({
			config: configWith({ toolMode: "llm", phaseMode: "llm", models: [] }),
			complete: recorder().complete,
			now: () => 0,
		});
		const result = await summarizer.summarize({
			side: "phase",
			messages: TURNS,
		});
		const reminder = result.outcome === "unconfigured" ? result.reminder : "";

		expect(reminder).toContain("summarizer.models");
		expect(reminder).toContain("summarizer.phaseMode");
	});
});

describe("programmatic side", () => {
	it("extracts the tool page without a request and keeps the llm side unconfigured", async () => {
		const fake = recorder();
		const summarizer = createSummarizer({
			config: configWith({
				toolMode: "programmatic",
				phaseMode: "llm",
				models: [],
			}),
			complete: fake.complete,
			now: () => 0,
		});
		const tool = await summarizer.summarize({
			side: "tool",
			messages: [TOOL_OUTPUT],
		});
		const phase = await summarizer.summarize({
			side: "phase",
			messages: TURNS,
		});

		expect(tool.outcome).toBe("ok");
		expect(tool.outcome === "ok" ? tool.text : "").toContain(
			"command: pnpm test",
		);
		// 指针由 compaction 层按落盘结果渲染，摘要模块不再拼路径。
		expect(tool.outcome === "ok" ? tool.text : "").not.toContain("## Pages");
		expect(phase.outcome).toBe("unconfigured");
		expect(fake.requests).toHaveLength(0);
	});

	it("runs both sides programmatically with zero requests", async () => {
		const fake = recorder();
		const summarizer = createSummarizer({
			config: configWith({
				toolMode: "programmatic",
				phaseMode: "programmatic",
				models: ["backend"],
			}),
			complete: fake.complete,
			now: () => 0,
		});
		const tool = await summarizer.summarize({
			side: "tool",
			messages: [TOOL_OUTPUT],
		});
		const phase = await summarizer.summarize({
			side: "phase",
			messages: TURNS,
		});

		expect([tool.outcome, phase.outcome]).toEqual(["ok", "ok"]);
		expect(fake.requests).toHaveLength(0);
	});

	it("still asks the model on a configured llm side", async () => {
		const fake = recorder();
		const summarizer = createSummarizer({
			config: configWith({
				toolMode: "programmatic",
				phaseMode: "llm",
				models: ["backend"],
			}),
			complete: fake.complete,
			now: () => 0,
		});
		const phase = await summarizer.summarize({
			side: "phase",
			messages: TURNS,
		});
		const tool = await summarizer.summarize({
			side: "tool",
			messages: [TOOL_OUTPUT],
		});

		expect(phase.outcome).toBe("ok");
		expect(tool.outcome).toBe("ok");
		expect(fake.requests.map((request) => request.model)).toEqual(["backend"]);
	});
});
