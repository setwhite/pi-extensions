import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	createExtension,
	createMainExtension,
} from "../../src/extension/index.ts";
import { createPiChild } from "../../src/extension/pi-child.ts";
import { testConfig } from "../support/config.ts";
import { fakeClient } from "../support/fake-client.ts";
import { fakePi } from "../support/fake-pi.ts";

function deps() {
	const fake = fakeClient();
	return {
		loadConfig: () => testConfig({ runRetentionMs: 0 }),
		createClient: () => fake.client,
		runsDir: () => mkdtempSync(join(tmpdir(), "pi-herdr-runs-")),
		sessionsDir: () => mkdtempSync(join(tmpdir(), "pi-herdr-sessions-")),
		outboxFile: () =>
			join(mkdtempSync(join(tmpdir(), "pi-herdr-outbox-")), "outbox.json"),
		child: createPiChild(),
		inHerdr: true,
	};
}

describe("main entry", () => {
	it("gives the control tool to the main agent", async () => {
		const { pi, tools, fire } = fakePi();
		createExtension(deps())(pi);

		await fire("session_start", { type: "session_start", reason: "new" });

		expect(tools.map((tool) => tool.name)).toEqual(["subagent"]);
	});

	it("loads config from PI_CODING_AGENT_DIR with a leading tilde", async () => {
		const directory = mkdtempSync(join(tmpdir(), "pi-herdr-agent-"));
		try {
			const data = join(directory, "pi-herdr-subagents-lite");
			mkdirSync(data);
			writeFileSync(join(data, "config.json"), '{"toolName":"helper"}');
			const home = dirname(directory);
			vi.stubEnv("HOME", home);
			vi.stubEnv("USERPROFILE", home);
			vi.stubEnv("PI_CODING_AGENT_DIR", `~/${basename(directory)}`);
			vi.stubEnv("HERDR_ENV", "0");
			const { pi, tools, fire } = fakePi();
			createMainExtension(process.env)(pi);

			await fire("session_start", { type: "session_start", reason: "new" });

			expect(tools.map((tool) => tool.name)).toEqual(["helper"]);
		} finally {
			vi.unstubAllEnvs();
			rmSync(directory, { recursive: true, force: true });
		}
	});
});
