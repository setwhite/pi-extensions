import { describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import type {
	Complete,
	CompletionRequest,
	TranscriptMessage,
} from "../../src/summary/contract.ts";
import { createSummarizer } from "../../src/summary/index.ts";

const COLD_PAGE = "C:/cold/e-9-aaaa.md";
const REPLY = `topic: tests
facts:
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
			coldPagePath: COLD_PAGE,
		});
		const phase = await summarizer.summarize({
			side: "phase",
			messages: TURNS,
			coldPagePath: COLD_PAGE,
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
			coldPagePath: COLD_PAGE,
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
			coldPagePath: COLD_PAGE,
		});
		const phase = await summarizer.summarize({
			side: "phase",
			messages: TURNS,
			coldPagePath: COLD_PAGE,
		});

		expect(tool.outcome).toBe("ok");
		expect(tool.outcome === "ok" ? tool.text : "").toContain(
			`When checking pnpm test, read ${COLD_PAGE}`,
		);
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
			coldPagePath: COLD_PAGE,
		});
		const phase = await summarizer.summarize({
			side: "phase",
			messages: TURNS,
			coldPagePath: COLD_PAGE,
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
			coldPagePath: COLD_PAGE,
		});
		const tool = await summarizer.summarize({
			side: "tool",
			messages: [TOOL_OUTPUT],
			coldPagePath: COLD_PAGE,
		});

		expect(phase.outcome).toBe("ok");
		expect(tool.outcome).toBe("ok");
		expect(fake.requests.map((request) => request.model)).toEqual(["backend"]);
	});
});
