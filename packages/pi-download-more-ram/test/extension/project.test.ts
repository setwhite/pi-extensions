import type {
	SessionEntry,
	SessionProjection,
} from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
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
});
