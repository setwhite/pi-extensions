import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const fixture = fileURLToPath(
	new URL("./fixtures/spawn-exit.mjs", import.meta.url),
);

describe("short-lived node process", () => {
	it("stays alive across readiness polling and exits 0", () => {
		const result = spawnSync(process.execPath, [fixture], {
			encoding: "utf8",
			timeout: 15_000,
		});

		expect(result.stderr).not.toContain("unsettled top-level await");
		expect(result.stdout.trim()).toBe("ok");
		expect(result.status).toBe(0);
	});
});
