import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../src/config/index.ts";
import type { TranscriptMessage } from "../../src/summary/contract.ts";
import { programmaticSummary } from "../../src/summary/programmatic.ts";

const NOTICE = DEFAULTS.guidance.archiveNotice;
const TEMPLATE = DEFAULTS.guidance.referenceTemplate;
const COLD_PAGE = "C:/cold/e-7-cccc.md";

const OUTPUT = [
	"$ pnpm test",
	"src/summary/chunk.ts: 5 tests passed",
	"the middle of the output stays out of the preview",
	"exit code 1",
].join("\n");

function toolMessage(text: string): TranscriptMessage {
	return { role: "tool", text, tokens: 9000 };
}

function extract(text: string, label = "output") {
	return programmaticSummary({
		notice: NOTICE,
		referenceTemplate: TEMPLATE,
		coldPagePath: COLD_PAGE,
		messages: [toolMessage(text)],
		label,
	});
}

describe("programmaticSummary", () => {
	it("extracts commands, exit codes, paths and head and tail previews", () => {
		expect(extract(OUTPUT).facts).toEqual([
			"command: pnpm test",
			"exit code: 1",
			"file: src/summary/chunk.ts",
			"head: $ pnpm test",
			"tail: exit code 1",
		]);
	});

	it("renders the path pointer from the cold page path", () => {
		expect(extract(OUTPUT).pointers).toEqual([
			`When checking pnpm test, read ${COLD_PAGE}`,
		]);
	});

	it("keeps the archive notice", () => {
		expect(extract(OUTPUT).notice).toBe(NOTICE);
	});

	it("falls back to the label when the topic has no command or text", () => {
		const record = extract("   ", "tool output");

		expect(record.pointers).toEqual([
			`When checking tool output, read ${COLD_PAGE}`,
		]);
	});

	it("keeps the head of the first message and the tail of the last", () => {
		const record = programmaticSummary({
			notice: NOTICE,
			referenceTemplate: TEMPLATE,
			coldPagePath: COLD_PAGE,
			messages: [toolMessage("first head"), toolMessage("last tail")],
			label: "output",
		});

		expect(record.facts).toContain("head: first head");
		expect(record.facts).toContain("tail: last tail");
	});
});
