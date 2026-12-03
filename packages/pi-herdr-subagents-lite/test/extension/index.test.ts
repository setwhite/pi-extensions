import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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

	it("reads PI_CODING_AGENT_DIR and registers the tool outside herdr", async () => {
		const { pi, tools, fire } = fakePi();
		createMainExtension({
			PI_CODING_AGENT_DIR: mkdtempSync(join(tmpdir(), "pi-herdr-agent-")),
			HERDR_ENV: "0",
		})(pi);

		await fire("session_start", { type: "session_start", reason: "new" });

		expect(tools.map((tool) => tool.name)).toEqual(["subagent"]);
	});
});
