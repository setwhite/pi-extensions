import type { AssistantMessage, Message, PrewarmJob, Stream } from "./types.ts";

export async function streamDirectory(
	stream: Stream,
	job: PrewarmJob,
	messages: Message[],
	signal: AbortSignal,
): Promise<AssistantMessage> {
	signal.throwIfAborted();
	const assistant = await stream(
		job.model,
		{ messages },
		{
			sessionId: job.sessionId,
			// An alternate ending may share the prefix, never the live thread.
			disableContinuation: true,
			// Pi 1.12's Codex adapter keys its socket by sessionId and does not
			// honor disableContinuation. Leave that socket free for the next turn.
			...(job.model.api === "openai-codex-responses" && { transport: "sse" }),
			signal,
			maxRetries: 0,
		},
	).result();
	if (assistant.stopReason === "aborted" || signal.aborted) throw abortError();
	if (assistant.stopReason === "length")
		throw new Error("prewarm output was truncated");
	if (assistant.stopReason === "error")
		throw new Error(assistant.errorMessage ?? "provider error");
	return assistant;
}

export function textOf(assistant: AssistantMessage): string {
	const parts: string[] = [];
	for (const block of assistant.content) {
		if (block.type === "text" && typeof block.text === "string") {
			parts.push(block.text);
		}
	}
	return parts.join("\n");
}

function abortError(): Error {
	const error = new Error("prewarm aborted");
	error.name = "AbortError";
	return error;
}

export function isAbort(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"name" in error &&
		error.name === "AbortError"
	);
}

export function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
