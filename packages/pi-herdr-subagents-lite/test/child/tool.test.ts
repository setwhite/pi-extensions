import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { guidanceFromEnv } from "../../src/child/guidance.ts";
import { createRequestInputTool } from "../../src/child/tool.ts";

const runDir = (): string => mkdtempSync(join(tmpdir(), "pi-herdr-child-"));

type Tool = ReturnType<typeof createRequestInputTool>;

async function ask(tool: Tool): Promise<string> {
	const result = await tool.execute("call", {
		questions: [{ question: "which flag?" }],
	});
	return (result.content[0] as { text: string }).text;
}

describe("request_input text", () => {
	const tool = createRequestInputTool({ runDir: runDir() });

	it("keeps one guideline", () => {
		expect(tool.promptGuidelines).toEqual([
			"request_input: ask every independent question in one call, and never ask in prose.",
		]);
	});

	it("keeps the description", () => {
		expect(tool.description).toBe(
			"Ask the agent that started you; the answer arrives as a message.",
		);
	});

	it("says what happens after the call", async () => {
		expect(await ask(createRequestInputTool({ runDir: runDir() }))).toBe(
			"recorded (seq 1). End the turn.",
		);
	});

	it("falls back to the defaults when the env value is broken", () => {
		const tool = createRequestInputTool({
			runDir: runDir(),
			guidance: guidanceFromEnv('{"promptGuidelines":"nope"}'),
		});

		expect(tool.description).toBe(
			"Ask the agent that started you; the answer arrives as a message.",
		);
		expect(tool.promptGuidelines).toEqual([
			"request_input: ask every independent question in one call, and never ask in prose.",
		]);
	});

	it("applies the parent guidance override", () => {
		const custom = createRequestInputTool({
			runDir: runDir(),
			guidance: {
				description: "Ask me.",
				promptGuidelines: ["tool-name: one call."],
			},
		});

		expect(custom.description).toBe("Ask me.");
		expect(custom.promptGuidelines).toEqual(["request_input: one call."]);
	});
});
