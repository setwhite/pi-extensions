import type { TranscriptMessage } from "./contract.ts";

/** 一块按 token 预算切出来的消息，顺序与原文一致。 */
export interface Chunk {
	messages: TranscriptMessage[];
	tokens: number;
}

/**
 * 按顺序贪心装块：单条消息不拆，块内 token 和不超过 chunkMaxTokens，
 * 只有单条消息本身就超预算时才独占一块。首尾与顺序都不动。
 */
export function chunkMessages(
	messages: readonly TranscriptMessage[],
	chunkMaxTokens: number,
): Chunk[] {
	const chunks: Chunk[] = [];
	let current: TranscriptMessage[] = [];
	let tokens = 0;

	for (const message of messages) {
		if (current.length > 0 && tokens + message.tokens > chunkMaxTokens) {
			chunks.push({ messages: current, tokens });
			current = [];
			tokens = 0;
		}
		current.push(message);
		tokens += message.tokens;
	}
	if (current.length > 0) chunks.push({ messages: current, tokens });
	return chunks;
}
