import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { registerChild } from "../../src/child/index.ts";
import { readChildResult } from "../../src/protocol/index.ts";
import { fakePi } from "../support/fake-pi.ts";

function tempDir(): string {
	return mkdtempSync(join(tmpdir(), "pi-herdr-child-"));
}

describe("child with its own subagents", () => {
	it.each([
		[true, "completed", "waiting"],
		[true, "error", "waiting"],
		[false, "completed", "turn_end"],
	] as const)(
		"pending=%s, outcome=%s -> %s",
		async (pending, outcome, state) => {
			const runDir = tempDir();
			let handler: (event: unknown, ctx: unknown) => unknown = () => undefined;
			registerChild(
				{
					on: (_event, next) => {
						handler = next as typeof handler;
					},
					registerTool: () => undefined,
				},
				{ runDir, depth: 1, pending: () => pending },
			);
			await handler({ outcome, message: { content: [] } }, {});
			const saved = JSON.parse(
				readFileSync(join(runDir, "result.json"), "utf8"),
			);
			expect(saved.state).toBe(state);
			expect(saved.errorKind).toBeUndefined();
		},
	);
});

describe("child extension", () => {
	it("registers only the request_input tool", () => {
		const { pi, tools } = fakePi();

		registerChild(pi, { runDir: tempDir(), depth: 1 });

		expect(tools.map((tool) => tool.name)).toEqual(["request_input"]);
	});

	it("applies the guidance env to the tool", () => {
		const { pi, tools } = fakePi();

		process.env.PI_SUBAGENT_GUIDANCE = JSON.stringify({
			description: "Ask me.",
		});
		try {
			registerChild(pi, { runDir: tempDir(), depth: 1 });
		} finally {
			delete process.env.PI_SUBAGENT_GUIDANCE;
		}

		expect(tools[0]?.description).toBe("Ask me.");
	});

	it("keeps the default text when the guidance env is broken", () => {
		const { pi, tools } = fakePi();

		process.env.PI_SUBAGENT_GUIDANCE = '{"promptGuidelines":"nope"}';
		try {
			registerChild(pi, { runDir: tempDir(), depth: 1 });
		} finally {
			delete process.env.PI_SUBAGENT_GUIDANCE;
		}

		expect(tools[0]?.description).toBe(
			"Send questions to the parent agent. Answers arrive as messages.",
		);
	});

	it("writes the assistant text on every turn end", async () => {
		const runDir = tempDir();
		const { pi, fire } = fakePi();
		registerChild(pi, { runDir, depth: 1 });

		await fire("turn_end", {
			type: "turn_end",
			outcome: "completed",
			message: {
				content: [
					{ type: "text", text: "the answer" },
					{ type: "toolCall", name: "read" },
				],
				stopReason: "stop",
			},
			toolResults: [],
		});

		expect(await readChildResult(runDir)).toMatchObject({
			seq: 1,
			state: "turn_end",
			text: "the answer",
		});
	});

	it("writes a structured error instead of an empty done on 429", async () => {
		const runDir = tempDir();
		const { pi, fire } = fakePi();
		registerChild(pi, { runDir, depth: 1 });

		await fire("turn_end", {
			type: "turn_end",
			outcome: "error",
			message: {
				content: [],
				stopReason: "error",
				errorMessage: "429 Too Many Requests: rate limit exceeded",
			},
			toolResults: [],
		});

		expect(await readChildResult(runDir)).toMatchObject({
			seq: 1,
			state: "error",
			errorKind: "rate_limited",
			errorMessage: "429 Too Many Requests: rate limit exceeded",
		});
	});

	it("does nothing without a run directory", () => {
		const { pi, tools } = fakePi();

		registerChild(pi, { runDir: undefined, depth: 1 });

		expect(tools).toEqual([]);
	});

	it("refuses to register when the depth guard is not set", () => {
		const { pi, tools } = fakePi();

		registerChild(pi, { runDir: tempDir(), depth: 0 });

		expect(tools).toEqual([]);
	});
});
