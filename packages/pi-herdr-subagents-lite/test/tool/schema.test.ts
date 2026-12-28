import { describe, expect, it } from "vitest";
import { parameters } from "../../src/tool/schema.ts";
import { toolText } from "../../src/tool/text.ts";
import { testConfig } from "../support/config.ts";

interface Property {
	description?: string;
}

const properties = (
	parameters as unknown as { properties: Record<string, Property> }
).properties;

function described(): string[] {
	const names: string[] = [];
	for (const [name, field] of Object.entries(properties)) {
		if (field.description !== undefined) {
			names.push(name);
		}
	}
	return names;
}

describe("tool schema", () => {
	it("exposes the action and its inputs as top-level properties", () => {
		expect(parameters).not.toHaveProperty("oneOf");
		expect(parameters).toMatchObject({
			properties: {
				action: { enum: ["spawn", "steer", "inspect", "stop"] },
				id: { type: "string" },
				objective: {
					type: "string",
					description:
						"State the goal, constraints, and expected deliverable. Ask for concise findings and supporting evidence.",
				},
				context: {
					type: "string",
					description:
						"Pass only relevant background. Prefer file paths over pasted content.",
				},
				message: { type: "string" },
			},
			required: ["action"],
		});
	});

	it("describes only the fields whose name is not enough", () => {
		expect(described().sort()).toEqual([
			"action",
			"after",
			"context",
			"cwd",
			"message",
			"model",
			"objective",
			"removeWorktree",
			"skills",
			"subagents",
			"thinking",
			"tools",
			"worktree",
		]);
	});

	it("spells out the traps that cost a wrong spawn", () => {
		expect(properties.tools?.description).toBe(
			"Replaces default tool set; keep codemode if present.",
		);
		expect(properties.worktree?.description).toBe(
			"Create a separate Git worktree. Omit to run in cwd.",
		);
		expect(properties.skills?.description).toBe("Extra skill paths.");
		expect(properties.message?.description).toBe(
			"Interrupts a running child first.",
		);
		expect(properties.model?.description).toBe(
			"Omit unless the user named a model; the child then uses the default from pi settings.",
		);
		expect(properties.thinking?.description).toBe(
			"Omit unless the user asked for a level; the child then uses the default from pi settings.",
		);
		expect(properties.removeWorktree?.description).toBe(
			"Default false. Removal may discard unmerged changes.",
		);
	});
});

describe("tool text", () => {
	const text = toolText(testConfig());

	it("says how results come back", () => {
		expect(text.description).toBe(
			"Run subagents in isolated contexts. Results arrive as messages.",
		);
	});

	it("sends no prompt snippet", () => {
		expect(text.promptSnippet).toBe("");
	});

	it("keeps only the cross-field rules", () => {
		expect(text.promptGuidelines).toHaveLength(4);
		expect(text.promptGuidelines.join("\n")).not.toMatch(
			/cannot spawn children/i,
		);
	});

	it("tells the parent to stop after a spawn", () => {
		expect(text.promptGuidelines[1]).toBe(
			"subagent: After spawn, do not wait or poll.",
		);
	});

	it("tells the parent when to split off work", () => {
		expect(text.promptGuidelines[0]).toBe(
			"subagent: Delegate context-heavy exploration, long-running tasks, and independent work that can run in parallel. Keep small, focused checks local.",
		);
	});

	it("tells the parent how to answer needs_input", () => {
		expect(text.promptGuidelines.join("\n")).toMatch(
			/on needs_input, reply with steer only for live questions/i,
		);
	});
});
