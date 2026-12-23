import { existsSync } from "node:fs";
import { SessionManager } from "@earendil-works/pi-coding-agent";

// A "working" pane can merely be waiting for a provider connection.
export function hasModelCall(file: string, tool: string): boolean {
	if (!existsSync(file)) return false;
	return SessionManager.open(file)
		.getEntries()
		.some(
			(entry) =>
				entry.type === "message" &&
				entry.message.role === "assistant" &&
				entry.message.usage.output > 0 &&
				entry.message.content.some(
					(block) => block.type === "toolCall" && block.name === tool,
				),
		);
}
