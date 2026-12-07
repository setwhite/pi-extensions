import { describe, expect, it } from "vitest";
import { chunkMessages } from "../../src/summary/chunk.ts";

const msg = (text: string, tokens: number) => ({
	role: "user" as const,
	text,
	tokens,
});

/** 8 条 50 token 的消息，总 400；预算 100 时按顺序两两成块。 */
const MESSAGES = Array.from({ length: 8 }, (_, index) => msg(`m${index}`, 50));

describe("chunkMessages", () => {
	it("returns no chunk when there is no message", () => {
		expect(chunkMessages([], 100)).toEqual([]);
	});

	it("packs messages in order without exceeding the budget", () => {
		const chunks = chunkMessages(MESSAGES, 100);

		expect(chunks.map((chunk) => chunk.messages.map((m) => m.text))).toEqual([
			["m0", "m1"],
			["m2", "m3"],
			["m4", "m5"],
			["m6", "m7"],
		]);
		expect(chunks.map((chunk) => chunk.tokens)).toEqual([100, 100, 100, 100]);
	});

	it("splits the tokens into ceil(tokens / chunkMaxTokens) chunks", () => {
		const chunks = chunkMessages(MESSAGES, 100);

		expect(chunks).toHaveLength(Math.ceil(400 / 100));
	});

	it("keeps a single oversized message whole", () => {
		const chunks = chunkMessages([msg("big", 400), msg("small", 50)], 100);

		expect(chunks.map((chunk) => chunk.messages.map((m) => m.text))).toEqual([
			["big"],
			["small"],
		]);
	});

	it("keeps every token, the first message and the last one", () => {
		const messages = Array.from({ length: 5 }, (_, index) =>
			msg(`m${index}`, 30),
		);
		const chunks = chunkMessages(messages, 100);
		const tokens = chunks.reduce((sum, chunk) => sum + chunk.tokens, 0);

		expect(tokens).toBe(150);
		expect(chunks[0]?.messages[0]?.text).toBe("m0");
		expect(chunks.at(-1)?.messages.at(-1)?.text).toBe("m4");
	});
});
