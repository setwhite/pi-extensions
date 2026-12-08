import { describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import type {
	CompletionRequest,
	Summarizer,
	SummaryRecord,
	TranscriptMessage,
} from "../../src/summary/contract.ts";
import { createSummarizer } from "../../src/summary/index.ts";

/** 模型回复的固定形状：只有事实，路径与 topic 都不由模型写。 */
const REPLY = `facts:
- ran pnpm test
- exit code 0`;

function configWith(summarizer: Partial<Config["summarizer"]> = {}): Config {
	const config = structuredClone(DEFAULTS);
	config.summarizer = {
		...config.summarizer,
		models: ["backend"],
		...summarizer,
	};
	return config;
}

function message(text: string, tokens = 100): TranscriptMessage {
	return { role: "user", text, tokens };
}

/** 4 条各 100 token 的消息；chunkMaxTokens 100 时正好四块。 */
const MESSAGES = ["m0", "m1", "m2", "m3"].map((text) => message(text));

interface Recorder {
	complete: (request: CompletionRequest) => Promise<string>;
	requests: CompletionRequest[];
}

function recorder(
	reply: string | ((request: CompletionRequest) => string),
): Recorder {
	const requests: CompletionRequest[] = [];
	return {
		requests,
		complete: async (request) => {
			requests.push(request);
			return typeof reply === "function" ? reply(request) : reply;
		},
	};
}

async function summarize(
	summarizer: Summarizer,
	overrides: {
		messages?: TranscriptMessage[];
		previous?: SummaryRecord[];
	} = {},
) {
	return summarizer.summarize({
		side: "phase",
		messages: overrides.messages ?? MESSAGES,
		previous: overrides.previous,
	});
}

describe("summary request", () => {
	const recorderStub = recorder(REPLY);
	const summarizer = createSummarizer({
		config: configWith(),
		complete: recorderStub.complete,
		now: () => 1000,
	});

	it("sends no tool definitions", async () => {
		await summarize(summarizer);
		const [request] = recorderStub.requests;

		expect(Object.keys(request ?? {}).sort()).toEqual([
			"model",
			"prompt",
			"signal",
		]);
	});

	it("asks the configured backend model", async () => {
		await summarize(summarizer);

		expect(recorderStub.requests[0]?.model).toBe("backend");
	});

	it("writes the archive notice verbatim", async () => {
		await summarize(summarizer);

		expect(recorderStub.requests[0]?.prompt).toContain(
			DEFAULTS.guidance.archiveNotice,
		);
	});

	it("asks for facts only, with no placeholder for the model to fill", async () => {
		await summarize(summarizer);
		const prompt = recorderStub.requests[0]?.prompt ?? "";

		expect([...prompt.matchAll(/\{[^{}]*\}/g)]).toEqual([]);
		expect(prompt).toContain("facts:");
		expect(prompt).not.toContain("topic:");
	});

	it("forbids tool calls exactly once", async () => {
		await summarize(summarizer);
		const prompt = recorderStub.requests[0]?.prompt ?? "";

		expect(prompt.split("Do not call tools").length - 1).toBe(1);
	});

	it("stays plain English without a Chinese template", async () => {
		await summarize(summarizer);

		expect(recorderStub.requests[0]?.prompt ?? "").not.toMatch(
			/[\u4e00-\u9fff]/,
		);
	});

	it("does not restate what config fields mean", async () => {
		await summarize(summarizer);
		const prompt = recorderStub.requests[0]?.prompt ?? "";

		for (const field of [
			"chunkMaxTokens",
			"toolMode",
			"phaseMode",
			"maxConsecutiveFailures",
			"cooldownMs",
			"archiveNotice",
			"referenceTemplate",
		]) {
			expect(prompt, field).not.toContain(field);
		}
	});
});

describe("summary body", () => {
	it("keeps the model facts and renders no page pointer", async () => {
		const stub = recorder(REPLY);
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);
		const text = result.outcome === "ok" ? result.text : "";

		expect(text).toContain("- ran pnpm test");
		expect(text).not.toContain("## Pages");
	});

	it("carries the earlier summary into the prompt", async () => {
		const stub = recorder(REPLY);
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});
		await summarize(summarizer, {
			previous: [
				{
					notice: DEFAULTS.guidance.archiveNotice,
					facts: ["kept from the earlier run"],
					open: ["Ship the parser"],
					done: [],
				},
			],
		});

		expect(stub.requests[0]?.prompt).toContain("Existing summary:");
		expect(stub.requests[0]?.prompt).toContain("kept from the earlier run");
		expect(stub.requests[0]?.prompt).toContain("Ship the parser");
	});
});

describe("model-written pointer filter", () => {
	it("drops a fact that has the template shape", async () => {
		const config = configWith();
		config.guidance.referenceTemplate = "Run {topic}, then read {path}";
		const stub = recorder(
			"facts:\n- Run auth, then read C:/decoy/never.md\n- exit code 1",
		);
		const summarizer = createSummarizer({
			config,
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);
		const text = result.outcome === "ok" ? result.text : "";

		expect(text).not.toContain("C:/decoy/never.md");
		expect(text).toContain("exit code 1");
	});

	it("keeps a normal fact that merely starts like the template", async () => {
		const config = configWith();
		config.guidance.referenceTemplate = "Run {topic}, then read {path}";
		const stub = recorder("facts:\n- Run the migration twice\n- exit code 1");
		const summarizer = createSummarizer({
			config,
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);

		expect(result.outcome === "ok" ? result.text : "").toContain(
			"Run the migration twice",
		);
	});
});

describe("chunked requests", () => {
	it("sends one request per chunk and keeps the head and the tail", async () => {
		const stub = recorder(REPLY);
		const summarizer = createSummarizer({
			config: configWith({ chunkMaxTokens: 100 }),
			complete: stub.complete,
			now: () => 0,
		});
		await summarize(summarizer);
		const prompts = stub.requests.map((request) => request.prompt);

		expect(prompts).toHaveLength(4);
		expect(prompts[0]).toContain("m0");
		expect(prompts[3]).toContain("m3");
	});

	it("collects the facts of every chunk once", async () => {
		const stub = recorder(REPLY);
		const summarizer = createSummarizer({
			config: configWith({ chunkMaxTokens: 100 }),
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);
		const text = result.outcome === "ok" ? result.text : "";

		expect(text.split("ran pnpm test").length - 1).toBe(1);
	});
});
