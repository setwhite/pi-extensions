import { describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import type {
	CompletionRequest,
	Summarizer,
	SummaryRecord,
	TranscriptMessage,
} from "../../src/summary/contract.ts";
import { createSummarizer } from "../../src/summary/index.ts";
import { renderReference } from "../../src/summary/prompt.ts";

const COLD_PAGE = "C:/agent/pi-download-more-ram/pages/s1/e-9-aaaa.md";
const DECOY = "C:/decoy/never-use.md";

/** 模型回复的固定形状：一行 topic 加若干条事实。 */
const REPLY = `topic: tests
facts:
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
		coldPagePath: COLD_PAGE,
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

	it("names only the {topic} placeholder and never asks for {path}", async () => {
		await summarize(summarizer);
		const prompt = recorderStub.requests[0]?.prompt ?? "";
		const placeholders = [
			...new Set([...prompt.matchAll(/\{[^{}]*\}/g)].map((match) => match[0])),
		];

		expect(placeholders).toEqual(["{topic}"]);
		expect(prompt).not.toContain("{path}");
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

describe("local path pointer", () => {
	it("renders {topic} from the model and {path} from the caller", () => {
		expect(
			renderReference("When checking {topic}, read {path}", "tests", COLD_PAGE),
		).toBe(`When checking tests, read ${COLD_PAGE}`);
	});

	it("takes {topic} from the reply and {path} from the cold page", async () => {
		const stub = recorder(REPLY);
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);
		const pointer = `When checking tests, read ${COLD_PAGE}`;

		expect(result.outcome).toBe("ok");
		expect(result.outcome === "ok" ? result.text : "").toContain(pointer);
	});

	it("never adopts a pointer the model wrote itself", async () => {
		const stub = recorder(
			`topic: tests
facts:
- When checking tests, read ${DECOY}
- ran pnpm test`,
		);
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);
		const text = result.outcome === "ok" ? result.text : "";

		expect(text).toContain(`When checking tests, read ${COLD_PAGE}`);
		expect(text).not.toContain(DECOY);
		expect(text.split("When checking").length - 1).toBe(1);
	});

	it("follows guidance.referenceTemplate", async () => {
		const config = configWith();
		config.guidance.referenceTemplate = "To revisit {topic}, open {path}";
		const stub = recorder(REPLY);
		const summarizer = createSummarizer({
			config,
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);

		expect(result.outcome === "ok" ? result.text : "").toContain(
			`To revisit tests, open ${COLD_PAGE}`,
		);
	});

	it("keeps an existing pointer from the earlier summary verbatim", async () => {
		const kept = "When checking config, read C:/cold/e-0-bbbb.md";
		const stub = recorder(REPLY);
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer, {
			previous: [
				{
					notice: DEFAULTS.guidance.archiveNotice,
					facts: [],
					open: [],
					done: [],
					pointers: [kept],
				},
			],
		});

		expect(result.outcome === "ok" ? result.text : "").toContain(kept);
	});
});

describe("topic across chunks", () => {
	it("takes the first non-empty topic instead of the first chunk", async () => {
		const replies = [
			"facts:\n- ran pnpm test",
			"topic: second\nfacts:\n- exit 0",
		];
		let index = 0;
		const stub = recorder(() => replies[index++] ?? "");
		const summarizer = createSummarizer({
			config: configWith({ chunkMaxTokens: 100 }),
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);

		expect(result.outcome === "ok" ? result.text : "").toContain(
			`When checking second, read ${COLD_PAGE}`,
		);
	});

	it("collapses whitespace in the topic", async () => {
		const stub = recorder("topic:   auth    migration\nfacts:\n- ran it");
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);

		expect(result.outcome === "ok" ? result.text : "").toContain(
			`When checking auth migration, read ${COLD_PAGE}`,
		);
	});

	it("truncates a long topic to 80 characters", async () => {
		const stub = recorder(`topic: ${"x".repeat(200)}\nfacts:\n- ran it`);
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);

		expect(result.outcome === "ok" ? result.text : "").toContain(
			`When checking ${"x".repeat(80)}, read ${COLD_PAGE}`,
		);
	});
});

describe("model-written pointer filter", () => {
	it("drops a fact that has the template shape", async () => {
		const config = configWith();
		config.guidance.referenceTemplate = "Run {topic}, then read {path}";
		const stub = recorder(
			"topic: auth\nfacts:\n- Run auth, then read C:/decoy/never.md\n- exit code 1",
		);
		const summarizer = createSummarizer({
			config,
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);
		const text = result.outcome === "ok" ? result.text : "";

		expect(text).not.toContain("C:/decoy/never.md");
		expect(text).toContain(
			"Run auth, then read C:/agent/pi-download-more-ram/pages/s1/e-9-aaaa.md",
		);
	});

	it("keeps a normal fact that merely starts like the template", async () => {
		const config = configWith();
		config.guidance.referenceTemplate = "Run {topic}, then read {path}";
		const stub = recorder(
			"topic: auth\nfacts:\n- Run the migration twice\n- exit code 1",
		);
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

	it("renders a single new pointer for all chunks", async () => {
		const stub = recorder(REPLY);
		const summarizer = createSummarizer({
			config: configWith({ chunkMaxTokens: 100 }),
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);
		const text = result.outcome === "ok" ? result.text : "";

		expect(
			text.split(`When checking tests, read ${COLD_PAGE}`).length - 1,
		).toBe(1);
	});
});
