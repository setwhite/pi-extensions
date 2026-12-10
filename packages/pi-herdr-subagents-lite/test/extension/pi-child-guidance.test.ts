import { describe, expect, it } from "vitest";
import { createPiChild, piChildEnv } from "../../src/extension/pi-child.ts";

const input = {
	id: "alpha",
	runDir: "/runs/alpha",
	sessionFile: "/sessions/alpha.jsonl",
	excludeTools: [],
};

describe("pi child guidance", () => {
	it("passes the override as one env value", () => {
		expect(piChildEnv(input, { description: "Ask me." })).toMatchObject({
			PI_SUBAGENT_GUIDANCE: JSON.stringify({ description: "Ask me." }),
		});
	});

	it("omits the env value when nothing is overridden", () => {
		expect(piChildEnv(input)).not.toHaveProperty("PI_SUBAGENT_GUIDANCE");
		expect(piChildEnv(input, {})).not.toHaveProperty("PI_SUBAGENT_GUIDANCE");
	});

	it("passes a fixed override to every command", () => {
		const child = createPiChild({
			guidance: { promptGuidelines: ["tool-name: one call."] },
		});

		expect(child.command(input).env.PI_SUBAGENT_GUIDANCE).toBe(
			JSON.stringify({ promptGuidelines: ["tool-name: one call."] }),
		);
	});
});
