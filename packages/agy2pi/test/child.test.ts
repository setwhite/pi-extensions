import { describe, expect, it } from "vitest";
import { createCliChild } from "../src/cli/child.ts";

const input = {
	id: "alpha",
	runDir: "/runs/alpha",
	sessionFile: "/sessions/alpha.jsonl",
	excludeTools: ["ask"],
};

describe("cli child", () => {
	it("passes the guidance override to the child env", () => {
		const child = createCliChild({ guidance: { description: "Ask me." } });

		expect(child.command(input).env.PI_SUBAGENT_GUIDANCE).toBe(
			JSON.stringify({ description: "Ask me." }),
		);
	});

	it("sets no guidance env when nothing is overridden", () => {
		const child = createCliChild();

		expect(child.command(input).env).toEqual({
			PI_SUBAGENT_DEPTH: "1",
			PI_SUBAGENT_ID: "alpha",
			PI_SUBAGENT_RUN_DIR: "/runs/alpha",
		});
	});
});
