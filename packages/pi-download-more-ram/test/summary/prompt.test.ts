import { describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import type {
	CompletionRequest,
	Summarizer,
	TranscriptMessage,
} from "../../src/summary/contract.ts";
import { createSummarizer } from "../../src/summary/index.ts";
import { parseCompletion, pointerShape } from "../../src/summary/prompt.ts";

/** 模型回复的固定形状：facts / open / done 三段，路径与 topic 都不由模型写。 */
const REPLY = `facts:
- ran pnpm test
- exit code 0
open:
- fix flaky e2e timeout
done:
- wired summary parser`;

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
	} = {},
) {
	return summarizer.summarize({
		side: "phase",
		messages: overrides.messages ?? MESSAGES,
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

	it("asks for facts, open and done with no placeholder for the model to fill", async () => {
		await summarize(summarizer);
		const prompt = recorderStub.requests[0]?.prompt ?? "";

		expect([...prompt.matchAll(/\{[^{}]*\}/g)]).toEqual([]);
		expect(prompt).toContain("facts:");
		expect(prompt).toContain("open:");
		expect(prompt).toContain("done:");
		expect(prompt).not.toContain("topic:");
		expect(prompt).not.toContain("Existing summary:");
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
	it("keeps facts, open and done and renders no page pointer", async () => {
		const stub = recorder(REPLY);
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);

		expect(result.outcome).toBe("ok");
		if (result.outcome !== "ok") return;
		expect(result.record.facts).toEqual(["ran pnpm test", "exit code 0"]);
		expect(result.record.open).toEqual(["fix flaky e2e timeout"]);
		expect(result.record.done).toEqual(["wired summary parser"]);
		expect(result.text).toContain("## Open");
		expect(result.text).toContain("- fix flaky e2e timeout");
		expect(result.text).toContain("## Done");
		expect(result.text).toContain("- wired summary parser");
		expect(result.text).not.toContain("## Pages");
	});

	it("caps a single chunk at 12 facts, 5 open and 5 done", async () => {
		const reply = [
			"facts:",
			...Array.from({ length: 16 }, (_, i) => `- fact ${i}`),
			"open:",
			...Array.from({ length: 8 }, (_, i) => `- open ${i}`),
			"done:",
			...Array.from({ length: 8 }, (_, i) => `- done ${i}`),
		].join("\n");
		const stub = recorder(reply);
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);

		expect(result.outcome).toBe("ok");
		if (result.outcome !== "ok") return;
		expect(result.record.facts).toHaveLength(12);
		expect(result.record.facts[0]).toBe("fact 0");
		expect(result.record.facts[11]).toBe("fact 11");
		expect(result.record.open).toHaveLength(5);
		expect(result.record.open[4]).toBe("open 4");
		expect(result.record.done).toHaveLength(5);
		expect(result.record.done[4]).toBe("done 4");
	});
});

describe("model-written pointer filter", () => {
	it("drops pointer-shaped lines across facts, open and done", async () => {
		const config = configWith();
		config.guidance.referenceTemplate = "Run {topic}, then read {path}";
		const stub = recorder(
			[
				"facts:",
				"- Run auth, then read C:/decoy/never.md",
				"- exit code 1",
				"open:",
				"- Run logs, then read C:/decoy/open.md",
				"- add unit tests",
				"done:",
				"- Run build, then read C:/decoy/done.md",
				"- migrated parser",
			].join("\n"),
		);
		const summarizer = createSummarizer({
			config,
			complete: stub.complete,
			now: () => 0,
		});
		const result = await summarize(summarizer);

		expect(result.outcome).toBe("ok");
		if (result.outcome !== "ok") return;
		expect(result.record.facts).toEqual(["exit code 1"]);
		expect(result.record.open).toEqual(["add unit tests"]);
		expect(result.record.done).toEqual(["migrated parser"]);
	});

	it("ignores unknown trailing sections like Pages and Git status when parsing", () => {
		const parsed = parseCompletion(
			[
				"## Facts",
				"- kept fact",
				"## Open",
				"- kept open",
				"## Done",
				"- kept done",
				"## Pages",
				"- should not leak into done",
				"## Git status",
				"- M src/index.ts",
			].join("\n"),
			pointerShape(DEFAULTS.guidance.referenceTemplate),
		);

		expect(parsed).toEqual({
			facts: ["kept fact"],
			open: ["kept open"],
			done: ["kept done"],
		});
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
