import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	RUN_STATUSES,
	WORKTREE_CLEANUPS,
} from "pi-herdr-subagents-lite/protocol";
import { describe, expect, it } from "vitest";
import { USAGE } from "../src/cli/args.ts";
import { ERROR_HINTS } from "../src/cli/envelope.ts";
import { CLI_CODES } from "../src/cli/errors.ts";

const PLUGIN = join(import.meta.dirname, "..", "plugins", "agy2pi-subagents");
const read = (name: string): string =>
	readFileSync(join(PLUGIN, name), "utf8").replaceAll("\r\n", "\n");

const RULES = read("rules/AGENTS.md");
const SKILL = read("skills/agy2pi/SKILL.md");
const CLI = join(import.meta.dirname, "..", "src", "cli");
const PARSER_FILE: Record<string, string> = {
	parseSpawn: "spawn.ts",
	parseSteer: "steer.ts",
	parseInspect: "inspect.ts",
	parseStop: "stop.ts",
};
const CJK = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/;

/** 人工步骤与内部故障不进 Skill；理由见 spec 0004「不做的」。 */
const NOT_IN_SKILL = {
	commands: new Set(["install-plugin"]),
	flags: new Set(["--no-wait"]),
	codes: new Set(["write_failed", "install_failed"]),
};

function commandsInUsage(): string[] {
	return USAGE.split("\n")
		.slice(1)
		.map((line) => /^\s+([a-z][a-z0-9-]*)/.exec(line)?.[1])
		.filter((name): name is string => name !== undefined);
}

/** 从 parse<Command> 的 options 表读参数名，新增参数不写进 SKILL 就会红。 */
function flagsOf(parser: string): string[] {
	const file = PARSER_FILE[parser];
	expect(file, parser).toBeDefined();
	const source = readFileSync(join(CLI, file ?? ""), "utf8");
	const start = source.indexOf(`export function ${parser}`);
	const end = source.indexOf("\n}", start);
	expect(start, parser).toBeGreaterThan(-1);
	expect(end, parser).toBeGreaterThan(start);
	return [
		...source.slice(start, end).matchAll(/"([a-z][a-z0-9-]*)": \{ type:/g),
	].map(([, name]) => `--${name}`);
}

const MODEL_FLAGS = [
	...flagsOf("parseSpawn"),
	...flagsOf("parseSteer"),
	...flagsOf("parseInspect"),
	...flagsOf("parseStop"),
].filter((flag) => !NOT_IN_SKILL.flags.has(flag));

describe("plugin prompt text", () => {
	it("keeps the resident rules short and points at wait", () => {
		expect(RULES.split("\n").length).toBeLessThanOrEqual(20);
		expect(RULES).toContain("agy2pi wait");
		expect(RULES).toContain("WaitMsBeforeAsync");
		expect(RULES).not.toContain("NotificationTimeoutSeconds: ");
	});

	it("delegates context-heavy work without passing raw output back and forth", () => {
		expect(RULES).toContain("delegate context-heavy exploration");
		expect(RULES).toContain("Keep small, focused checks local.");
		expect(SKILL).toContain("file paths");
		expect(SKILL).toContain("concise findings and supporting evidence");
	});

	it("writes both files in English", () => {
		expect(CJK.test(RULES)).toBe(false);
		expect(CJK.test(SKILL)).toBe(false);
	});

	it("documents every model-facing command and no invented one", () => {
		const documented = new Set(
			[...SKILL.matchAll(/agy2pi ([a-z][a-z0-9-]*)/g)].map(([, name]) => name),
		);
		for (const command of commandsInUsage()) {
			if (NOT_IN_SKILL.commands.has(command)) continue;
			expect(documented, command).toContain(command);
		}
		for (const command of documented) {
			expect(commandsInUsage(), command).toContain(command);
		}
	});

	it("documents every model-facing flag", () => {
		for (const flag of MODEL_FLAGS) {
			expect(SKILL, flag).toContain(flag);
		}
	});

	it("documents every run status", () => {
		for (const status of RUN_STATUSES) {
			expect(SKILL, status).toContain(status);
		}
	});

	it("documents every actionable exit code", () => {
		for (const code of CLI_CODES) {
			if (NOT_IN_SKILL.codes.has(code)) continue;
			expect(SKILL, code).toContain(`${code}`);
		}
	});

	it("documents every error hint the envelope can print", () => {
		for (const hint of Object.keys(ERROR_HINTS)) {
			expect(SKILL, hint).toContain(hint);
		}
	});

	it("documents every worktree cleanup verdict", () => {
		for (const verdict of WORKTREE_CLEANUPS) {
			expect(SKILL, verdict).toContain(verdict);
		}
	});

	it("explains that stalled is a running notification", () => {
		expect(SKILL).toContain("`running (stalled, ...)`: the pane stays open.");
	});
});
