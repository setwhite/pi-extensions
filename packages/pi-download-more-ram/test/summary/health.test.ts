import { describe, expect, it } from "vitest";
import { type Config, DEFAULTS } from "../../src/config/index.ts";
import type {
	Complete,
	CompletionRequest,
	HealthState,
	Summarizer,
	TranscriptMessage,
} from "../../src/summary/contract.ts";
import {
	gate,
	recordFailure,
	recordSuccess,
	settle,
} from "../../src/summary/health.ts";
import { createSummarizer } from "../../src/summary/index.ts";

const REPLY = `topic: tests
facts:
- ran pnpm test`;
const COLD_PAGE = "C:/cold/e-9-aaaa.md";
const MESSAGES: TranscriptMessage[] = [
	{ role: "user", text: "m0", tokens: 100 },
];
const IDLE: HealthState = { health: "idle", failures: 0, coolingUntil: 0 };

function configWith(summarizer: Partial<Config["summarizer"]> = {}): Config {
	const config = structuredClone(DEFAULTS);
	config.summarizer = {
		...config.summarizer,
		models: ["a", "b"],
		retries: 0,
		timeoutMs: 50,
		cooldownMs: 1000,
		maxConsecutiveFailures: 3,
		...summarizer,
	};
	return config;
}

type Behavior = "ok" | "fail" | "hang";

interface FakeChain {
	complete: Complete;
	requests: CompletionRequest[];
}

function fakeChain(behavior: Record<string, Behavior>): FakeChain {
	const requests: CompletionRequest[] = [];
	const complete: Complete = (request) => {
		requests.push(request);
		const mode = behavior[request.model] ?? "fail";
		if (mode === "hang") return new Promise<string>(() => undefined);
		if (mode === "fail") {
			return Promise.reject(new Error(`model ${request.model} failed`));
		}
		return Promise.resolve(REPLY);
	};
	return { complete, requests };
}

/** 可控时钟：冷却到期与否由测试推进，不睡真时间。 */
function session(config: Config, complete: Complete, clock: { now: number }) {
	return createSummarizer({ config, complete, now: () => clock.now });
}

async function summarize(
	summarizer: Summarizer,
	manual = false,
	signal?: AbortSignal,
) {
	return summarizer.summarize({
		side: "phase",
		messages: MESSAGES,
		coldPagePath: COLD_PAGE,
		manual,
		signal,
	});
}

describe("fallback chain", () => {
	it("walks the models in order until one answers", async () => {
		const fake = fakeChain({ a: "fail", b: "ok" });
		const summarizer = session(configWith(), fake.complete, { now: 0 });
		const result = await summarize(summarizer);

		expect(result.outcome).toBe("ok");
		expect(fake.requests.map((request) => request.model)).toEqual(["a", "b"]);
		expect(result.health).toEqual(IDLE);
	});

	it("retries the whole chain before giving up", async () => {
		const fake = fakeChain({ a: "fail", b: "fail" });
		const summarizer = session(configWith({ retries: 1 }), fake.complete, {
			now: 0,
		});
		const result = await summarize(summarizer);

		expect(result.outcome).toBe("failed");
		expect(fake.requests.map((request) => request.model)).toEqual([
			"a",
			"b",
			"a",
			"b",
		]);
	});

	it("moves to the next model when a request times out", async () => {
		const fake = fakeChain({ a: "hang", b: "ok" });
		const summarizer = session(configWith({ timeoutMs: 20 }), fake.complete, {
			now: 0,
		});
		const result = await summarize(summarizer);

		expect(result.outcome).toBe("ok");
		expect(fake.requests.map((request) => request.model)).toEqual(["a", "b"]);
		expect(fake.requests[0]?.signal.aborted).toBe(true);
	});
});

describe("cooling down", () => {
	it("returns cooling_down inside the window without a new request", async () => {
		const fake = fakeChain({ a: "fail", b: "fail" });
		const clock = { now: 0 };
		const summarizer = session(configWith(), fake.complete, clock);
		const first = await summarize(summarizer);
		const requestsBefore = fake.requests.length;
		clock.now += 999;
		const second = await summarize(summarizer);

		expect(first.outcome).toBe("failed");
		expect(first.health).toEqual({
			health: "cooling_down",
			failures: 1,
			coolingUntil: 1000,
		});
		expect(second.outcome).toBe("cooling_down");
		expect(fake.requests).toHaveLength(requestsBefore);
	});

	it("opens the circuit once maxConsecutiveFailures is reached", async () => {
		const fake = fakeChain({ a: "fail", b: "fail" });
		const clock = { now: 0 };
		const summarizer = session(configWith(), fake.complete, clock);
		const outcomes: string[] = [];
		const states: HealthState[] = [];
		for (let round = 0; round < 3; round += 1) {
			const result = await summarize(summarizer);
			outcomes.push(result.outcome);
			states.push(result.health);
			clock.now += 1000;
		}

		expect(outcomes).toEqual(["failed", "failed", "failed"]);
		expect(states).toEqual([
			{ health: "cooling_down", failures: 1, coolingUntil: 1000 },
			{ health: "cooling_down", failures: 2, coolingUntil: 2000 },
			{ health: "circuit_open", failures: 3, coolingUntil: 0 },
		]);
	});

	it("stops requesting while the circuit is open", async () => {
		const fake = fakeChain({ a: "fail", b: "fail" });
		const clock = { now: 0 };
		const summarizer = session(configWith(), fake.complete, clock);
		for (let round = 0; round < 3; round += 1) {
			await summarize(summarizer);
			clock.now += 1000;
		}
		const requestsBefore = fake.requests.length;
		const result = await summarize(summarizer);

		expect(result.outcome).toBe("circuit_open");
		expect(fake.requests).toHaveLength(requestsBefore);
	});
});

describe("manual probe during the cooldown", () => {
	it("lets one request through and keeps the count on failure", async () => {
		const fake = fakeChain({ a: "fail", b: "fail" });
		const clock = { now: 0 };
		const summarizer = session(configWith(), fake.complete, clock);
		await summarize(summarizer);
		const requestsBefore = fake.requests.length;
		const result = await summarize(summarizer, true);

		expect(result.outcome).toBe("failed");
		expect(fake.requests.length).toBeGreaterThan(requestsBefore);
		expect(result.health).toEqual({
			health: "cooling_down",
			failures: 2,
			coolingUntil: 1000,
		});
	});

	it("still refuses an automatic request inside the cooldown", async () => {
		const behavior: Record<string, Behavior> = { a: "fail", b: "fail" };
		const fake = fakeChain(behavior);
		const clock = { now: 0 };
		const summarizer = session(configWith(), fake.complete, clock);
		await summarize(summarizer);
		behavior.a = "ok";
		fake.requests.length = 0;
		const result = await summarize(summarizer);

		expect(result.outcome).toBe("cooling_down");
		expect(fake.requests).toHaveLength(0);
	});
});

describe("manual probe", () => {
	it("lets one request through and closes on success", async () => {
		const clock = { now: 0 };
		const behavior: Record<string, Behavior> = { a: "fail", b: "fail" };
		const fake = fakeChain(behavior);
		const summarizer = session(configWith(), fake.complete, clock);
		for (let round = 0; round < 3; round += 1) {
			await summarize(summarizer);
			clock.now += 1000;
		}
		behavior.a = "ok";
		fake.requests.length = 0;
		const result = await summarize(summarizer, true);

		expect(result.outcome).toBe("ok");
		expect(fake.requests.map((request) => request.model)).toEqual(["a"]);
		expect(result.health).toEqual(IDLE);
	});

	it("keeps the circuit open when the probe fails", async () => {
		const clock = { now: 0 };
		const fake = fakeChain({ a: "fail", b: "fail" });
		const summarizer = session(configWith(), fake.complete, clock);
		for (let round = 0; round < 3; round += 1) {
			await summarize(summarizer);
			clock.now += 1000;
		}
		const requestsBefore = fake.requests.length;
		const result = await summarize(summarizer, true);

		expect(result.outcome).toBe("failed");
		expect(result.health).toEqual({
			health: "circuit_open",
			failures: 3,
			coolingUntil: 0,
		});
		expect(fake.requests.length).toBeGreaterThan(requestsBefore);
	});
});

describe("caller abort", () => {
	it("sends nothing when the signal is already aborted", async () => {
		const fake = fakeChain({ a: "ok", b: "ok" });
		const summarizer = session(configWith(), fake.complete, { now: 0 });
		const controller = new AbortController();
		controller.abort();
		const result = await summarize(summarizer, false, controller.signal);

		expect(result.outcome).toBe("aborted");
		expect(fake.requests).toHaveLength(0);
		expect(summarizer.health()).toEqual(IDLE);
	});

	it("stops the chain and counts no failure", async () => {
		const controller = new AbortController();
		const requests: CompletionRequest[] = [];
		const complete: Complete = (request) => {
			requests.push(request);
			controller.abort();
			return Promise.reject(new Error("aborted"));
		};
		const summarizer = session(configWith(), complete, { now: 0 });
		const result = await summarize(summarizer, false, controller.signal);

		expect(result.outcome).toBe("aborted");
		expect(requests.map((request) => request.model)).toEqual(["a"]);
		expect(summarizer.health()).toEqual(IDLE);
	});
});

describe("health transitions", () => {
	it("allows requests only when idle or after the cooldown", () => {
		expect(gate(IDLE, 0, false)).toBe("allow");
		expect(
			gate(
				{ health: "cooling_down", failures: 1, coolingUntil: 100 },
				99,
				false,
			),
		).toBe("cooling_down");
		expect(
			gate(
				{ health: "cooling_down", failures: 1, coolingUntil: 100 },
				100,
				false,
			),
		).toBe("allow");
		expect(
			gate({ health: "circuit_open", failures: 3, coolingUntil: 0 }, 0, false),
		).toBe("circuit_open");
		expect(
			gate({ health: "circuit_open", failures: 3, coolingUntil: 0 }, 0, true),
		).toBe("allow");
		expect(
			gate(
				{ health: "cooling_down", failures: 1, coolingUntil: 100 },
				99,
				true,
			),
		).toBe("allow");
	});

	it("turns an expired cooldown back to idle and keeps the count", () => {
		expect(
			settle({ health: "cooling_down", failures: 2, coolingUntil: 100 }, 100),
		).toEqual({ health: "idle", failures: 2, coolingUntil: 0 });
	});

	it("cools down on a failure below the threshold and opens at it", () => {
		expect(recordFailure(IDLE, 500, 3, 1000)).toEqual({
			health: "cooling_down",
			failures: 1,
			coolingUntil: 1500,
		});
		expect(
			recordFailure(
				{ health: "idle", failures: 2, coolingUntil: 0 },
				0,
				3,
				1000,
			),
		).toEqual({ health: "circuit_open", failures: 3, coolingUntil: 0 });
	});

	it("keeps the circuit open and the count after a failed probe", () => {
		const open: HealthState = {
			health: "circuit_open",
			failures: 3,
			coolingUntil: 0,
		};

		expect(recordFailure(open, 0, 3, 1000)).toEqual(open);
	});

	it("clears the count on success", () => {
		expect(
			recordSuccess({ health: "cooling_down", failures: 2, coolingUntil: 900 }),
		).toEqual(IDLE);
	});
});
