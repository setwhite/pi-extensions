import { describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import { chunkMessages } from "../../src/summary/chunk.ts";
import type { Complete } from "../../src/summary/contract.ts";
import { summarizeWithModel } from "../../src/summary/llm.ts";

const msg = (text: string, tokens: number) => ({
	role: "user" as const,
	text,
	tokens,
});

function configWith(
	summarizer: Partial<Config["summarizer"]> = {},
	prewarm: Partial<Config["prewarm"]> = {},
): Config {
	const config = structuredClone(DEFAULTS);
	config.summarizer = {
		...config.summarizer,
		models: ["backend"],
		retries: 0,
		chunkMaxTokens: 100,
		...summarizer,
	};
	config.prewarm = { ...config.prewarm, maxConcurrency: 2, ...prewarm };
	return config;
}

function deferred<T>() {
	let resolve: (value: T) => void = () => undefined;
	let reject: (error: unknown) => void = () => undefined;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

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

describe("parallel map across chunks", () => {
	it("runs chunks concurrently up to maxConcurrency and preserves input order", async () => {
		const four = [0, 1, 2, 3].map((i) => msg(`chunk-${i}`, 100));
		const gates = four.map(() => deferred<string>());
		let inFlight = 0;
		let maxInFlight = 0;
		const started: number[] = [];

		const complete: Complete = async (request) => {
			const match = /chunk-(\d+)/.exec(request.prompt);
			const index = Number(match?.[1] ?? -1);
			const gate = gates[index];
			if (gate === undefined) throw new Error(`unexpected chunk ${index}`);
			started.push(index);
			inFlight += 1;
			maxInFlight = Math.max(maxInFlight, inFlight);
			try {
				return await gate.promise;
			} finally {
				inFlight -= 1;
			}
		};

		const pending = summarizeWithModel({
			config: configWith({ chunkMaxTokens: 100 }, { maxConcurrency: 2 }),
			messages: four,
			complete,
		});

		await Promise.resolve();
		expect(started).toEqual([0, 1]);
		expect(inFlight).toBe(2);

		// 后块先返回：chunk 1 先于 chunk 0，chunk 3 先于 chunk 2。
		gates[1]?.resolve("facts:\n- fact-1\nopen:\n- open-1\ndone:\n- done-1");
		await new Promise((resolve) => setImmediate(resolve));
		expect(started).toEqual([0, 1, 2]);
		expect(maxInFlight).toBe(2);

		gates[0]?.resolve("facts:\n- fact-0\nopen:\n- open-0\ndone:\n- done-0");
		await new Promise((resolve) => setImmediate(resolve));
		expect(started).toEqual([0, 1, 2, 3]);
		expect(maxInFlight).toBe(2);

		gates[3]?.resolve("facts:\n- fact-3\nopen:\n- open-3\ndone:\n- done-3");
		gates[2]?.resolve("facts:\n- fact-2\nopen:\n- open-2\ndone:\n- done-2");

		const result = await pending;
		expect(result.outcome).toBe("ok");
		if (result.outcome !== "ok") return;
		expect(result.replies).toEqual([
			{ facts: ["fact-0"], open: ["open-0"], done: ["done-0"] },
			{ facts: ["fact-1"], open: ["open-1"], done: ["done-1"] },
			{ facts: ["fact-2"], open: ["open-2"], done: ["done-2"] },
			{ facts: ["fact-3"], open: ["open-3"], done: ["done-3"] },
		]);
		expect(maxInFlight).toBe(2);
	});

	it("stops launching remaining chunks after caller abort", async () => {
		const four = [0, 1, 2, 3].map((i) => msg(`chunk-${i}`, 100));
		const controller = new AbortController();
		const started: number[] = [];

		const complete: Complete = (request) => {
			const index = Number(/chunk-(\d+)/.exec(request.prompt)?.[1] ?? -1);
			started.push(index);
			return new Promise<string>((_resolve, reject) => {
				request.signal.addEventListener("abort", () => {
					reject(new Error("aborted"));
				});
			});
		};

		const pending = summarizeWithModel({
			config: configWith({ chunkMaxTokens: 100 }, { maxConcurrency: 2 }),
			messages: four,
			complete,
			signal: controller.signal,
		});

		await Promise.resolve();
		expect(started).toEqual([0, 1]);
		controller.abort();

		const result = await pending;
		expect(result.outcome).toBe("aborted");
		expect(started).toEqual([0, 1]);
	});

	it("stops launching remaining chunks when an earlier chunk fails fatally", async () => {
		const four = [0, 1, 2, 3].map((i) => msg(`chunk-${i}`, 100));
		const started: number[] = [];
		const gate1 = deferred<string>();

		const complete: Complete = async (request) => {
			const index = Number(/chunk-(\d+)/.exec(request.prompt)?.[1] ?? -1);
			started.push(index);
			if (index === 0) throw new Error("400 Bad Request");
			return new Promise<string>((resolve, reject) => {
				request.signal.addEventListener("abort", () =>
					reject(new Error("aborted")),
				);
				gate1.promise.then(resolve, reject);
			});
		};

		const result = await summarizeWithModel({
			config: configWith({ chunkMaxTokens: 100 }, { maxConcurrency: 2 }),
			messages: four,
			complete,
		});

		expect(result.outcome).toBe("failed");
		if (result.outcome !== "failed") return;
		expect(result.error).toContain("400 Bad Request");
		expect(started).toEqual([0, 1]);
	});
});
