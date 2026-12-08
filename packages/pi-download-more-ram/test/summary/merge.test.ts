import { describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import type {
	Complete,
	CompletionRequest,
	SummaryRecord,
} from "../../src/summary/contract.ts";
import { createSummarizer, reduceSummaries } from "../../src/summary/index.ts";
import { mergeSummaries, renderSummary } from "../../src/summary/merge.ts";

const NOTICE = DEFAULTS.guidance.archiveNotice;

function configWith(summarizer: Partial<Config["summarizer"]> = {}): Config {
	const config = structuredClone(DEFAULTS);
	config.summarizer = {
		...config.summarizer,
		models: ["backend"],
		retries: 0,
		...summarizer,
	};
	return config;
}

function recorder(
	reply: string | ((request: CompletionRequest) => Promise<string> | string),
) {
	const requests: CompletionRequest[] = [];
	const complete: Complete = async (request) => {
		requests.push(request);
		return typeof reply === "function" ? reply(request) : reply;
	};
	return { requests, complete };
}

/** 两条旧摘要：各一个未完成项、各一个已完成项，其中一项重复。 */
const EARLIER: SummaryRecord = {
	notice: NOTICE,
	facts: ["read src/config/schema.ts"],
	open: ["Ship the parser"],
	done: ["Read the config"],
};
const LATER: SummaryRecord = {
	notice: NOTICE,
	facts: ["ran pnpm test"],
	open: ["Wire the command"],
	done: ["Read the config"],
};

describe("mergeSummaries", () => {
	it("keeps every unfinished task in order", () => {
		expect(mergeSummaries([EARLIER, LATER]).open).toEqual([
			"Ship the parser",
			"Wire the command",
		]);
	});

	it("dedupes finished tasks", () => {
		expect(mergeSummaries([EARLIER, LATER]).done).toEqual(["Read the config"]);
	});

	it("keeps every fact without repeating the notice", () => {
		const merged = mergeSummaries([EARLIER, LATER]);
		const text = renderSummary(merged);

		expect(merged.facts).toEqual([
			"read src/config/schema.ts",
			"ran pnpm test",
		]);
		expect(text.split(NOTICE).length - 1).toBe(1);
	});

	it("returns an empty record for no summary", () => {
		expect(mergeSummaries([])).toEqual({
			notice: "",
			facts: [],
			open: [],
			done: [],
		});
	});

	it("normalizes case, whitespace and trailing punctuation keeping the latest phrasing", () => {
		const merged = mergeSummaries([
			{
				notice: NOTICE,
				facts: ["Ran pnpm test.", "Old unique fact"],
				open: ["Fix   CI!"],
				done: ["Setup repo;"],
			},
			{
				notice: NOTICE,
				facts: ["ran   pnpm test"],
				open: ["fix ci"],
				done: ["setup   repo"],
			},
		]);

		expect(merged.facts).toEqual(["Old unique fact", "ran   pnpm test"]);
		expect(merged.open).toEqual(["fix ci"]);
		expect(merged.done).toEqual(["setup   repo"]);
	});

	it("drops an earlier open item once a later chunk marks it done", () => {
		const merged = mergeSummaries([
			{
				notice: NOTICE,
				facts: [],
				open: ["Fix parser", "Write docs"],
				done: [],
			},
			{
				notice: NOTICE,
				facts: [],
				open: [],
				done: ["fix parser."],
			},
		]);

		expect(merged.open).toEqual(["Write docs"]);
		expect(merged.done).toEqual(["fix parser."]);
	});

	it("truncates to 25 facts, 8 open and 8 done keeping the newest items", () => {
		const merged = mergeSummaries([
			{
				notice: NOTICE,
				facts: Array.from({ length: 20 }, (_, i) => `fact-${i}`),
				open: Array.from({ length: 6 }, (_, i) => `open-${i}`),
				done: Array.from({ length: 6 }, (_, i) => `done-${i}`),
			},
			{
				notice: NOTICE,
				facts: Array.from({ length: 15 }, (_, i) => `fact-${20 + i}`),
				open: Array.from({ length: 6 }, (_, i) => `open-${6 + i}`),
				done: Array.from({ length: 6 }, (_, i) => `done-${6 + i}`),
			},
		]);

		expect(merged.facts).toHaveLength(25);
		expect(merged.facts[0]).toBe("fact-10");
		expect(merged.facts[24]).toBe("fact-34");
		expect(merged.open).toHaveLength(8);
		expect(merged.open[0]).toBe("open-4");
		expect(merged.open[7]).toBe("open-11");
		expect(merged.done).toHaveLength(8);
		expect(merged.done[0]).toBe("done-4");
		expect(merged.done[7]).toBe("done-11");
	});
});

describe("reduceSummaries and Summarizer.reduce", () => {
	it("shortcuts with zero model calls for a single bounded chunk without previousSummary or focus", async () => {
		const stub = recorder("facts:\n- should not be called");
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});

		const result = await summarizer.reduce({ records: [EARLIER] });

		expect(stub.requests).toHaveLength(0);
		expect(result.outcome).toBe("ok");
		if (result.outcome !== "ok") return;
		expect(result.record).toEqual(EARLIER);
		expect(result.text).toContain("- read src/config/schema.ts");
	});

	it("sends exactly one lightweight LLM Reduce request for multi-chunk with previousSummary and focus", async () => {
		const overLimitReply = [
			"facts:",
			"- When checking auth, read C:/cold/decoy.md",
			"- status is now green (supersedes earlier red)",
			...Array.from({ length: 30 }, (_, i) => `- reduced fact ${i}`),
			"open:",
			"- When checking logs, read C:/cold/open.md",
			...Array.from({ length: 10 }, (_, i) => `- reduced open ${i}`),
			"done:",
			"- When checking build, read C:/cold/done.md",
			...Array.from({ length: 10 }, (_, i) => `- reduced done ${i}`),
		].join("\n");
		const stub = recorder(overLimitReply);
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});

		const result = await summarizer.reduce({
			previousSummary: "## Facts\n- status was red",
			records: [EARLIER, LATER],
			focus: "keep test status only",
		});

		expect(stub.requests).toHaveLength(1);
		const prompt = stub.requests[0]?.prompt ?? "";
		expect(prompt).toContain("Previous summary:");
		expect(prompt).toContain("status was red");
		expect(prompt).toContain("Chunk 1:");
		expect(prompt).toContain("Chunk 2:");
		expect(prompt).toContain("Focus:");
		expect(prompt).toContain("keep test status only");
		expect(prompt.split("Do not call tools").length - 1).toBe(1);
		expect(prompt).not.toMatch(/[\u4e00-\u9fff]/);
		expect([...prompt.matchAll(/\{[^{}]*\}/g)]).toEqual([]);

		expect(result.outcome).toBe("ok");
		if (result.outcome !== "ok") return;
		expect(result.record.facts).toHaveLength(25);
		expect(result.record.facts[0]).toBe(
			"status is now green (supersedes earlier red)",
		);
		expect(result.record.open).toHaveLength(8);
		expect(result.record.done).toHaveLength(8);
		expect(result.text).not.toContain("C:/cold/decoy.md");
		expect(result.text).not.toContain("C:/cold/open.md");
		expect(result.text).not.toContain("C:/cold/done.md");
	});

	it("does not shortcut when a single chunk has focus, previousSummary, or exceeds 25 facts", async () => {
		const stub = recorder("facts:\n- condensed");
		const config = configWith();

		await reduceSummaries({
			config,
			records: [EARLIER],
			focus: "only schema",
			complete: stub.complete,
		});
		await reduceSummaries({
			config,
			records: [EARLIER],
			previousSummary: "## Facts\n- prior",
			complete: stub.complete,
		});
		await reduceSummaries({
			config,
			records: [
				{
					notice: NOTICE,
					facts: Array.from({ length: 26 }, (_, i) => `fact-${i}`),
					open: [],
					done: [],
				},
			],
			complete: stub.complete,
		});

		expect(stub.requests).toHaveLength(3);
	});

	it("falls back to programmatic latest-wins dedup without throwing when LLM Reduce fails", async () => {
		const stub = recorder(() => Promise.reject(new Error("503 upstream down")));
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 1000,
		});

		const result = await summarizer.reduce({
			previousSummary: "## Facts\n- Ran pnpm test.\n- old-0",
			records: [
				{
					notice: NOTICE,
					facts: Array.from({ length: 15 }, (_, i) => `mid-${i}`),
					open: ["Fix CI"],
					done: [],
				},
				{
					notice: NOTICE,
					facts: [
						"ran   pnpm test",
						...Array.from({ length: 15 }, (_, i) => `new-${i}`),
					],
					open: [],
					done: ["fix ci."],
				},
			],
		});

		expect(stub.requests).toHaveLength(1);
		expect(result.outcome).toBe("ok");
		if (result.outcome !== "ok") return;
		expect(result.record.facts).toHaveLength(25);
		expect(result.record.facts).toContain("ran   pnpm test");
		expect(result.record.facts).not.toContain("Ran pnpm test.");
		expect(result.record.facts).not.toContain("old-0");
		expect(result.record.facts.at(-1)).toBe("new-14");
		expect(result.record.open).toEqual([]);
		expect(result.record.done).toEqual(["fix ci."]);
		expect(result.health.health).toBe("cooling_down");
		expect(result.health.failures).toBe(1);
	});

	it("returns aborted without recording a failure when caller signal is aborted", async () => {
		const controller = new AbortController();
		const stub = recorder((request) => {
			controller.abort();
			return new Promise<string>((_resolve, reject) => {
				if (request.signal.aborted) reject(new Error("aborted"));
			});
		});
		const summarizer = createSummarizer({
			config: configWith(),
			complete: stub.complete,
			now: () => 0,
		});

		const result = await summarizer.reduce({
			records: [EARLIER, LATER],
			signal: controller.signal,
		});

		expect(result.outcome).toBe("aborted");
		expect(summarizer.health().failures).toBe(0);
	});

	it("falls back programmatically while cooling down on auto and probes on manual", async () => {
		let shouldFail = true;
		const stub = recorder(async () => {
			if (shouldFail) throw new Error("backend down");
			return "facts:\n- recovered by manual probe";
		});
		const clock = { now: 0 };
		const summarizer = createSummarizer({
			config: configWith({ cooldownMs: 5000 }),
			complete: stub.complete,
			now: () => clock.now,
		});

		await summarizer.reduce({ records: [EARLIER, LATER] });
		expect(stub.requests).toHaveLength(1);
		expect(summarizer.health().health).toBe("cooling_down");

		shouldFail = false;
		const autoResult = await summarizer.reduce({ records: [EARLIER, LATER] });
		expect(stub.requests).toHaveLength(1);
		expect(autoResult.outcome).toBe("ok");

		const manualResult = await summarizer.reduce({
			records: [EARLIER, LATER],
			manual: true,
		});
		expect(stub.requests).toHaveLength(2);
		expect(manualResult.outcome).toBe("ok");
		if (manualResult.outcome !== "ok") return;
		expect(manualResult.record.facts).toEqual(["recovered by manual probe"]);
		expect(manualResult.health.health).toBe("idle");
	});
});

describe("renderSummary", () => {
	const text = renderSummary(mergeSummaries([EARLIER, LATER]));

	it("lists both unfinished tasks", () => {
		expect(text).toContain("- Ship the parser");
		expect(text).toContain("- Wire the command");
	});

	it("lists a finished task once", () => {
		expect(text.split("Read the config").length - 1).toBe(1);
	});

	it("leaves the Pages block to the compaction layer", () => {
		expect(text).not.toContain("## Pages");
	});
});
