import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dataDir, loadConfig } from "../../src/config/index.ts";
import { toolText } from "../../src/tool/text.ts";
import { testConfig } from "../support/config.ts";

function agentDirWith(guidance: unknown): string {
	const dir = mkdtempSync(join(tmpdir(), "pi-herdr-guidance-"));
	mkdirSync(dataDir(dir), { recursive: true });
	writeFileSync(
		join(dataDir(dir), "config.json"),
		JSON.stringify({ guidance }),
	);
	return dir;
}

describe("guidance config", () => {
	it("is empty by default", () => {
		expect(
			loadConfig(mkdtempSync(join(tmpdir(), "pi-herdr-guidance-"))).guidance,
		).toEqual({});
	});

	it("keeps only the fields the user set", () => {
		const config = loadConfig(
			agentDirWith({ subagent: { spawnNote: "Awaiting." } }),
		);

		expect(config.guidance).toEqual({ subagent: { spawnNote: "Awaiting." } });
		expect(toolText(config).description).toBe(
			"Run pi subagents in herdr panes; results arrive later as messages.",
		);
		expect(toolText(config).promptSnippet).toBe("");
		expect(toolText(config).promptGuidelines).toHaveLength(3);
		expect(toolText(config).spawnNote).toBe("Awaiting.");
	});

	it("treats an empty list as clearing the rules", () => {
		const config = loadConfig(
			agentDirWith({ subagent: { promptGuidelines: [] } }),
		);

		expect(toolText(config).promptGuidelines).toEqual([]);
	});

	it("substitutes tool-name with the configured tool name", () => {
		const config = testConfig({
			toolName: "helper",
			guidance: { subagent: { promptGuidelines: ["tool-name: only rule."] } },
		});

		expect(toolText(config).promptGuidelines).toEqual(["helper: only rule."]);
		expect(
			toolText(testConfig({ toolName: "helper" })).promptGuidelines.every(
				(rule) => rule.startsWith("helper: "),
			),
		).toBe(true);
	});

	it("names an unknown tool id", () => {
		expect(() => loadConfig(agentDirWith({ nope: {} }))).toThrow(
			/guidance\.nope: unknown key/,
		);
	});

	it("rejects spawnNote on the child face", () => {
		expect(() =>
			loadConfig(agentDirWith({ request_input: { spawnNote: "x" } })),
		).toThrow(/guidance\.request_input\.spawnNote: unknown key/);
	});

	it("rejects a text that is not a string", () => {
		expect(() =>
			loadConfig(agentDirWith({ subagent: { description: 1 } })),
		).toThrow(/guidance\.subagent\.description: expected string/);
	});
});
