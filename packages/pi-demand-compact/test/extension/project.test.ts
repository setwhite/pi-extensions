import type {
	SessionEntry,
	SessionProjection,
} from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../../src/config/index.ts";
import { project } from "../../src/extension/project.ts";
import type { AgentMessage } from "../../src/extension/types.ts";

function user(text: string): AgentMessage {
	return { role: "user", content: text, timestamp: 1 } as AgentMessage;
}

function entryOf(id: string): SessionEntry {
	return {
		id,
		type: "message",
		message: user("hello"),
		timestamp: 1,
	} as unknown as SessionEntry;
}

function projectionOf(
	entries: readonly { id: string; text: string }[],
): SessionProjection {
	return {
		entries: entries.map(({ id, text }) => ({
			sourceEntry: entryOf(id),
			messages: [user(text)],
		})),
	} as unknown as SessionProjection;
}

describe("project", () => {
	it("skips a projection entry whose source is missing from the branch", () => {
		const view = project(
			[entryOf("kept")],
			projectionOf([
				{ id: "kept", text: "first" },
				{ id: "ghost", text: "second" },
			]),
		);

		expect(view.entries.map((entry) => entry.id)).toEqual(["kept"]);
	});

	it("strips thinking blocks from pageText while preserving context text and detects oversized toolCall inputs", () => {
		const cfg = structuredClone(DEFAULTS);
		cfg.tools.maxInputTokens = 100;
		const assistantMsg = {
			role: "assistant",
			content: [
				{ type: "thinking", thinking: "internal scratchpad" },
				{ type: "text", text: "Writing file now." },
				{
					type: "toolCall",
					id: "call-1",
					name: "write",
					arguments: { path: "src/app.ts", content: "x".repeat(800) },
				},
				{
					type: "toolCall",
					id: "call-signed",
					name: "write",
					thoughtSignature: "sig-xyz",
					arguments: { path: "src/signed.ts", content: "y".repeat(800) },
				},
			],
			timestamp: 1,
		} as unknown as AgentMessage;
		const src = {
			id: "a1",
			type: "message",
			message: assistantMsg,
			timestamp: 1,
		} as unknown as SessionEntry;
		const view = project(
			[src],
			{
				entries: [{ sourceEntry: src, messages: [assistantMsg] }],
			} as unknown as SessionProjection,
			cfg,
		);
		const item = view.entries[0];
		expect(item?.text).toContain("internal scratchpad");
		expect(item?.pageText).not.toContain("internal scratchpad");
		expect(item?.pageText).toContain("Writing file now.");
		expect(item?.oversizedInputs).toHaveLength(2);
		expect(item?.oversizedInputs?.[0]).toMatchObject({
			id: "call-1",
			name: "write",
			target: "src/app.ts",
			field: "content",
		});
		expect(item?.oversizedInputs?.[1]).toMatchObject({
			id: "call-signed",
			target: "src/signed.ts",
			content: "y".repeat(800),
		});
		expect(item?.assistantContent?.[3]).toMatchObject({
			id: "call-signed",
			thoughtSignature: "sig-xyz",
		});
	});

	it("keeps bash exit, cancel, truncation and full-output metadata", () => {
		const bash = {
			role: "bashExecution",
			command: "pnpm test",
			output: "last line",
			truncated: true,
			exitCode: 2,
			fullOutputPath: "/tmp/full.log",
			fullOutputError: "partial tail only",
			timestamp: 1,
		} as unknown as AgentMessage;
		const src = {
			id: "b1",
			type: "message",
			message: bash,
			timestamp: 1,
		} as unknown as SessionEntry;
		const view = project([src], {
			entries: [{ sourceEntry: src, messages: [bash] }],
		} as unknown as SessionProjection);
		const item = view.entries[0];
		expect(item).toMatchObject({
			command: "pnpm test",
			rawIndex: 0,
		});
		expect(item?.exitCode).toBe(2);
		expect(item?.truncated).toBe(true);
		expect(item?.fullOutputPath).toBe("/tmp/full.log");
		expect(item?.text).toContain("Command exited with code 2");
		expect(item?.text).toContain(
			"Output truncated. Full output: /tmp/full.log",
		);
		expect(item?.text).toContain("partial tail only");
		expect(item?.text).toContain("last line");
	});

	it("keeps cancelled bash commands marked in page text", () => {
		const bash = {
			role: "bashExecution",
			command: "sleep 99",
			output: "",
			cancelled: true,
			timestamp: 1,
		} as unknown as AgentMessage;
		const src = {
			id: "b2",
			type: "message",
			message: bash,
			timestamp: 1,
		} as unknown as SessionEntry;
		const view = project([src], {
			entries: [{ sourceEntry: src, messages: [bash] }],
		} as unknown as SessionProjection);
		expect(view.entries[0]?.cancelled).toBe(true);
		expect(view.entries[0]?.text).toContain("(command cancelled)");
	});
});
