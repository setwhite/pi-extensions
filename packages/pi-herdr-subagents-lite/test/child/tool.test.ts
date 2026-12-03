import { describe, expect, it } from "vitest";
import { createRequestInputTool } from "../../src/child/tool.ts";

describe("request_input text", () => {
	const tool = createRequestInputTool({ runDir: "/runs/alpha" });

	it("keeps one guideline", () => {
		expect(tool.promptGuidelines).toEqual([
			"request_input: use this instead of asking in prose; the orchestrator relays human answers.",
		]);
	});

	it("keeps the description", () => {
		expect(tool.description).toBe(
			"Ask the orchestrator a question, then end your turn and wait for the answer.",
		);
	});
});
