import type {
	AssistantMessage,
	Message,
	PrewarmJob,
	Stream,
	StreamOptions,
} from "./types.ts";

export async function streamDirectory(
	stream: Stream,
	job: PrewarmJob,
	messages: Message[],
	signal: AbortSignal,
	sleep: (ms: number, signal: AbortSignal) => Promise<void>,
): Promise<AssistantMessage> {
	const retries = job.config.prewarm.retries;
	let attempt = 0;
	for (;;) {
		if (signal.aborted) throw abortError();
		let assistant: AssistantMessage | undefined;
		let failure = "";
		try {
			const streamed = stream(
				job.model,
				{ messages },
				optionsOf(job.sessionId, signal),
			);
			assistant = await streamed.result();
		} catch (error) {
			if (signal.aborted) throw abortError();
			failure = messageOf(error);
		}
		if (assistant !== undefined) {
			if (assistant.stopReason === "aborted" || signal.aborted) {
				throw abortError();
			}
			if (assistant.stopReason === "length") {
				throw new Error("prewarm output was truncated");
			}
			if (assistant.stopReason !== "error") return assistant;
			failure = assistant.errorMessage ?? "provider error";
		}
		if (!retryable(failure) || attempt >= retries) {
			throw new Error(failure === "" ? "prewarm failed" : failure);
		}
		const delay = job.config.prewarm.backoffMs * 2 ** attempt;
		attempt += 1;
		await sleep(delay, signal);
	}
}

function optionsOf(sessionId: string, signal: AbortSignal): StreamOptions {
	return { sessionId, signal };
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

function retryable(message: string): boolean {
	if (/\b(429|5\d\d)\b/.test(message)) return true;
	if (
		/rate.?limit|overload|timeout|timed out|network|fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|socket/i.test(
			message,
		)
	) {
		return true;
	}
	if (
		/\b(400|401|403|404)\b|invalid.?api.?key|model.?not.?found|authentication|permission/i.test(
			message,
		)
	) {
		return false;
	}
	return true;
}

export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
	if (ms <= 0 || signal.aborted) {
		return signal.aborted ? Promise.reject(abortError()) : Promise.resolve();
	}
	return new Promise((resolve, reject) => {
		const cleanup = (): void => {
			clearTimeout(timer);
			signal.removeEventListener("abort", onAbort);
		};
		const onAbort = (): void => {
			cleanup();
			reject(abortError());
		};
		const timer = setTimeout(() => {
			cleanup();
			resolve();
		}, ms);
		signal.addEventListener("abort", onAbort, { once: true });
	});
}

export function abortError(): Error {
	const error = new Error("prewarm aborted");
	error.name = "AbortError";
	return error;
}

export function isAbort(error: unknown): boolean {
	return (
		(typeof error === "object" &&
			error !== null &&
			"name" in error &&
			error.name === "AbortError") ||
		(error instanceof Error && /abort/i.test(error.message))
	);
}

export function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
