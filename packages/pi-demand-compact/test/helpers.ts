import type { SessionManager } from "@earendil-works/pi-coding-agent";

type Message = Parameters<SessionManager["appendMessage"]>[0];

let clock = 1;

export function appendUser(manager: SessionManager, text: string): string {
	return manager.appendMessage({
		role: "user",
		content: text,
		timestamp: clock++,
	} as unknown as Message);
}

export function appendAssistant(
	manager: SessionManager,
	content: unknown[],
): string {
	return manager.appendMessage({
		role: "assistant",
		content,
		api: "test",
		provider: "test",
		model: "test",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: clock++,
	} as unknown as Message);
}

export function appendToolResult(
	manager: SessionManager,
	toolCallId: string,
	toolName: string,
	text: string,
	isError = false,
	nestedCalls?: unknown,
): string {
	return manager.appendMessage({
		role: "toolResult",
		toolCallId,
		toolName,
		content: [{ type: "text", text }],
		isError,
		...(nestedCalls ? { nestedCalls } : {}),
		timestamp: clock++,
	} as unknown as Message);
}
