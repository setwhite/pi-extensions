import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const PLUGIN = join(import.meta.dirname, "..", "plugins", "agy2pi-subagents");
const read = (name: string): string =>
	readFileSync(join(PLUGIN, name), "utf8").replaceAll("\r\n", "\n");

const RULES = read("rules/AGENTS.md");
const SKILL = read("skills/agy2pi/SKILL.md");
const CJK = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/;

describe("plugin prompt text", () => {
	it("keeps the resident rules short and points at wait", () => {
		expect(RULES.split("\n").length).toBeLessThanOrEqual(20);
		expect(RULES).toContain("agy2pi wait");
		expect(RULES).toContain("WaitMsBeforeAsync");
		expect(RULES).not.toContain("NotificationTimeoutSeconds: ");
	});

	it("writes both files in English", () => {
		expect(CJK.test(RULES)).toBe(false);
		expect(CJK.test(SKILL)).toBe(false);
	});

	it("lists every command the model may run", () => {
		for (const command of ["spawn", "steer", "wait", "inspect", "stop"]) {
			expect(SKILL).toContain(`agy2pi ${command}`);
		}
	});

	it("explains that stalled is a running notification", () => {
		expect(SKILL).toContain("`running (stalled, ...)`: the pane stays open.");
	});

	it("covers the codes a caller can act on", () => {
		for (const code of ["ambiguous_id", "rate_limited", "invalid_id"]) {
			expect(SKILL).toContain(code);
		}
	});
});
