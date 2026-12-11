import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
// Pi 在调用扩展工厂前已经加载宿主。
import "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import extension from "../../src/index.ts";
import { fakePi } from "../support/fake-pi.ts";

describe("main entry", () => {
	it("reads the tilde-resolved config only when the session starts", async () => {
		const directory = mkdtempSync(join(tmpdir(), "pi-herdr-agent-"));
		try {
			const data = join(directory, "pi-herdr-subagents-lite");
			mkdirSync(data);
			const home = dirname(directory);
			vi.stubEnv("HOME", home);
			vi.stubEnv("USERPROFILE", home);
			vi.stubEnv("PI_CODING_AGENT_DIR", `~/${basename(directory)}`);
			vi.stubEnv("HERDR_ENV", "0");
			vi.stubEnv("PI_SUBAGENT_DEPTH", "0");
			const { pi, tools, fire } = fakePi();
			await extension(pi as Parameters<typeof extension>[0]);

			writeFileSync(join(data, "config.json"), '{"toolName":"helper"}');
			await fire("session_start", { type: "session_start", reason: "new" });

			expect(tools.map((tool) => tool.name)).toEqual(["helper"]);
		} finally {
			vi.unstubAllEnvs();
			rmSync(directory, { recursive: true, force: true });
		}
	});
});
