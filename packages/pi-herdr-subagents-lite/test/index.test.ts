import { expect, it, vi } from "vitest";
import { fakePi } from "./support/fake-pi.ts";

it("exports the extension factory", async () => {
	const { default: extension } = await import("../src/index.ts");

	expect(typeof extension).toBe("function");
});

it("registers the child tool once, only after session_start", async () => {
	const { default: extension } = await import("../src/index.ts");
	const { pi, tools, fire } = fakePi();
	vi.stubEnv("PI_SUBAGENT_DEPTH", "1");
	vi.stubEnv("PI_SUBAGENT_RUN_DIR", "/child");
	try {
		expect(extension(pi as Parameters<typeof extension>[0])).toBeUndefined();
		expect(tools).toEqual([]);

		await fire("session_start", { type: "session_start", reason: "new" });
		await fire("session_start", { type: "session_start", reason: "resume" });

		expect(tools.map((tool) => tool.name)).toEqual(["request_input"]);
	} finally {
		vi.unstubAllEnvs();
	}
}, 15_000);
