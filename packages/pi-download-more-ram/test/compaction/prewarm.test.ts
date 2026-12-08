import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	type PageTarget,
	readSummary,
	writeSummary,
} from "../../src/cold-page/index.ts";
import {
	createPrewarm,
	type Slot,
	settle,
} from "../../src/compaction/prewarm.ts";
import type {
	PrewarmCoordinator,
	PrewarmState,
	PrewarmTask,
} from "../../src/compaction/task.ts";
import {
	createSummarizer,
	parseStoredRecord,
	type SummaryRecord,
} from "../../src/summary/index.ts";
import { type ConfigOverrides, configWith } from "./fixture.ts";

const RECORD: SummaryRecord = {
	notice: "Archived session history; raw pages are on disk.",
	facts: ["ran pnpm test"],
	open: [],
	done: [],
};

/** 放行一批微任务：pump 与落盘都在 await 之后。 */
function tick(): Promise<void> {
	return new Promise((resolve) => setImmediate(resolve));
}

interface Gate {
	resolve(record: SummaryRecord): void;
	reject(error: Error): void;
}

interface Fake {
	warm: PrewarmCoordinator;
	requests: { task: PrewarmTask; signal: AbortSignal }[];
	writes: PrewarmTask[];
	peak(): number;
	releaseNext(record: SummaryRecord): Promise<void>;
	rejectNext(error: Error): Promise<void>;
	releaseAll(record: SummaryRecord): Promise<void>;
	/** 放开被 hold 卡住的读缓存或写缓存。 */
	releaseHold(): Promise<void>;
}

interface FakeOptions {
	config?: ConfigOverrides;
	cache?: Map<string, SummaryRecord>;
	/** 把读缓存或写缓存卡在在途，用来把 abort 塞进这两个窗口。 */
	hold?: "read" | "write";
}

/** 注入的摘要调用挂起在测试手里：谁先完成、abort 何时落下都由用例决定。 */
function fakePrewarm(options: FakeOptions = {}): Fake {
	const cache = options.cache ?? new Map<string, SummaryRecord>();
	const requests: { task: PrewarmTask; signal: AbortSignal }[] = [];
	const writes: PrewarmTask[] = [];
	const gates: Gate[] = [];
	const holds: (() => void)[] = [];
	let inFlight = 0;
	let peak = 0;

	const held = (): Promise<void> =>
		new Promise<void>((resolve) => {
			holds.push(resolve);
		});

	const warm = createPrewarm({
		config: configWith(options.config),
		summarize: (task, signal) => {
			requests.push({ task, signal });
			inFlight += 1;
			peak = Math.max(peak, inFlight);
			return new Promise<SummaryRecord>((resolve, reject) => {
				gates.push({ resolve, reject });
			}).finally(() => {
				inFlight -= 1;
			});
		},
		readCache: async (task) => {
			if (options.hold === "read") await held();
			return cache.get(task.key);
		},
		writeCache: async (task, record) => {
			if (options.hold === "write") await held();
			writes.push(task);
			cache.set(task.key, record);
		},
	});

	const releaseNext = async (record: SummaryRecord): Promise<void> => {
		gates.shift()?.resolve(record);
		await tick();
	};

	return {
		warm,
		requests,
		writes,
		peak: () => peak,
		releaseNext,
		rejectNext: async (error) => {
			gates.shift()?.reject(error);
			await tick();
		},
		releaseAll: async (record) => {
			while (gates.length > 0) await releaseNext(record);
			await warm.pending();
		},
		releaseHold: async () => {
			for (const open of holds.splice(0)) open();
			await tick();
		},
	};
}

function taskOf(
	key: string,
	overrides: Partial<PrewarmTask> = {},
): PrewarmTask {
	return {
		key,
		side: "phase",
		tokens: 16_000,
		messages: [{ role: "user", text: "m0", tokens: 16_000 }],
		page: {
			agentDir: "C:/agent",
			sessionId: "s1",
			kind: "entry",
			entryId: key,
			content: "m0",
		},
		...overrides,
	};
}

describe("settle", () => {
	/** 单向状态机：只有 pending 走到终态，终态之间与终态之后一律不改。 */
	const transitions: [
		string,
		PrewarmState | undefined,
		PrewarmState,
		PrewarmState | undefined,
	][] = [
		["moves pending to ready", "pending", "ready", "ready"],
		["moves pending to failed", "pending", "failed", "failed"],
		["keeps ready against a late failure", "ready", "failed", "ready"],
		["keeps failed against a late record", "failed", "ready", "failed"],
		["keeps ready when asked for pending", "ready", "pending", "ready"],
		["keeps failed when asked for pending", "failed", "pending", "failed"],
		["creates no slot for an unknown key", undefined, "ready", undefined],
	];

	for (const [label, from, to, expected] of transitions) {
		it(label, () => {
			const slots = new Map<string, Slot>();
			if (from !== undefined) slots.set("k", { state: from });
			settle(slots, "k", { state: to });
			expect(slots.get("k")?.state).toBe(expected);
		});
	}
});

describe("same key", () => {
	it("sends one request for three turn_end calls", async () => {
		const fake = fakePrewarm();
		const task = taskOf("e1-aaaa");

		expect(fake.warm.request(task)).toBe("started");
		expect(fake.warm.request(task)).toBe("reused");
		expect(fake.warm.request(task)).toBe("reused");
		expect(fake.warm.state("e1-aaaa")).toBe("pending");
		await tick();
		expect(fake.requests).toHaveLength(1);

		await fake.releaseNext(RECORD);
		await fake.warm.pending();

		expect(fake.warm.state("e1-aaaa")).toBe("ready");
		expect(fake.warm.record("e1-aaaa")).toEqual(RECORD);
		expect(fake.requests).toHaveLength(1);
	});

	it("reuses a cached product without a request", async () => {
		const cached: SummaryRecord = { ...RECORD, facts: ["cached"] };
		const fake = fakePrewarm({ cache: new Map([["e2-bbbb", cached]]) });

		expect(fake.warm.request(taskOf("e2-bbbb"))).toBe("started");
		await fake.warm.pending();

		expect(fake.requests).toHaveLength(0);
		expect(fake.warm.state("e2-bbbb")).toBe("ready");
		expect(fake.warm.record("e2-bbbb")).toEqual(cached);
	});

	it("never puts a failed key back to pending", async () => {
		const fake = fakePrewarm();
		fake.warm.request(taskOf("e3-cccc"));
		await tick();
		await fake.rejectNext(new Error("backend down"));
		await fake.warm.pending();

		expect(fake.warm.state("e3-cccc")).toBe("failed");
		expect(fake.warm.request(taskOf("e3-cccc"))).toBe("reused");
		await tick();
		expect(fake.requests).toHaveLength(1);
	});
});

describe("prewarm gate", () => {
	it("skips every task when prewarm is disabled", async () => {
		const fake = fakePrewarm({ config: { prewarm: { enabled: false } } });

		expect(fake.warm.request(taskOf("e1-aaaa"))).toBe("skipped");
		await tick();

		expect(fake.requests).toHaveLength(0);
		expect(fake.warm.state("e1-aaaa")).toBeUndefined();
	});

	it("skips a phase task below phaseMinTokens", async () => {
		const fake = fakePrewarm();

		expect(fake.warm.request(taskOf("e1-aaaa", { tokens: 15_999 }))).toBe(
			"skipped",
		);
		await tick();

		expect(fake.requests).toHaveLength(0);
	});

	it("skips a tool task below bigToolTokens", async () => {
		const fake = fakePrewarm();

		expect(
			fake.warm.request(taskOf("e1-aaaa", { side: "tool", tokens: 7_999 })),
		).toBe("skipped");
		await tick();

		expect(fake.requests).toHaveLength(0);
	});

	it("starts once the task reaches its threshold", async () => {
		const fake = fakePrewarm();

		expect(fake.warm.request(taskOf("e1-aaaa", { tokens: 16_000 }))).toBe(
			"started",
		);
		await tick();

		expect(fake.requests).toHaveLength(1);
	});
});

describe("concurrency", () => {
	it("keeps at most maxConcurrency requests in flight", async () => {
		const fake = fakePrewarm({ config: { prewarm: { maxConcurrency: 2 } } });
		const keys = ["a", "b", "c", "d", "e"];
		for (const key of keys) fake.warm.request(taskOf(key));
		await tick();

		expect(fake.requests.map((request) => request.task.key)).toEqual([
			"a",
			"b",
		]);

		await fake.releaseAll(RECORD);

		expect(fake.peak()).toBe(2);
		expect(fake.requests.map((request) => request.task.key)).toEqual(keys);
		expect(keys.map((key) => fake.warm.state(key))).toEqual([
			"ready",
			"ready",
			"ready",
			"ready",
			"ready",
		]);
	});
});

describe("abortAll", () => {
	it("aborts every in-flight request, drops the queue and writes nothing", async () => {
		const fake = fakePrewarm({ config: { prewarm: { maxConcurrency: 2 } } });
		fake.warm.request(taskOf("a"));
		fake.warm.request(taskOf("b"));
		fake.warm.request(taskOf("c"));
		await tick();
		expect(fake.requests).toHaveLength(2);

		fake.warm.abortAll();

		expect(fake.requests.map((request) => request.signal.aborted)).toEqual([
			true,
			true,
		]);
		expect(fake.warm.state("c")).toBe("failed");

		await fake.releaseAll(RECORD);

		expect(fake.writes).toHaveLength(0);
		expect(fake.warm.state("a")).toBe("failed");
		expect(fake.warm.state("b")).toBe("failed");
		expect(fake.requests).toHaveLength(2);
		expect(fake.warm.request(taskOf("d"))).toBe("skipped");
	});

	it("keeps failed when the abort lands while the cache read is in flight", async () => {
		const cached: SummaryRecord = { ...RECORD, facts: ["from disk"] };
		const fake = fakePrewarm({
			cache: new Map([["a", cached]]),
			hold: "read",
		});
		fake.warm.request(taskOf("a"));
		await tick();
		expect(fake.warm.state("a")).toBe("pending");

		fake.warm.abortAll();
		expect(fake.warm.state("a")).toBe("failed");

		await fake.releaseHold();
		await fake.warm.pending();

		expect(fake.warm.state("a")).toBe("failed");
		expect(fake.warm.record("a")).toBeUndefined();
		expect(fake.requests).toHaveLength(0);
		expect(fake.writes).toHaveLength(0);
	});

	it("keeps failed when the abort lands while the cache write is in flight", async () => {
		const fake = fakePrewarm({ hold: "write" });
		fake.warm.request(taskOf("a"));
		await tick();
		await fake.releaseNext(RECORD);
		expect(fake.warm.state("a")).toBe("pending");

		fake.warm.abortAll();
		expect(fake.warm.state("a")).toBe("failed");

		await fake.releaseHold();
		await fake.warm.pending();

		expect(fake.warm.state("a")).toBe("failed");
		expect(fake.warm.record("a")).toBeUndefined();
	});
});

describe("failure reasons", () => {
	it("records why a key failed", async () => {
		const fake = fakePrewarm();
		fake.warm.request(taskOf("a"));
		await tick();

		await fake.rejectNext(new Error("backend down"));
		await fake.warm.pending();

		expect(fake.warm.state("a")).toBe("failed");
		expect(fake.warm.reason("a")).toBe("backend down");
	});

	it("records aborted for every key dropped by abortAll", async () => {
		const fake = fakePrewarm({ config: { prewarm: { maxConcurrency: 1 } } });
		fake.warm.request(taskOf("a"));
		fake.warm.request(taskOf("b"));
		await tick();

		fake.warm.abortAll();

		expect(fake.warm.reason("a")).toBe("aborted");
		expect(fake.warm.reason("b")).toBe("aborted");
		await fake.releaseAll(RECORD);
	});

	it("keeps no reason on a ready key", async () => {
		const fake = fakePrewarm();
		fake.warm.request(taskOf("a"));
		await tick();
		await fake.releaseNext(RECORD);

		expect(fake.warm.reason("a")).toBeUndefined();
	});
});

describe("partial failure", () => {
	it("marks only the failed key and keeps the ready product", async () => {
		const fake = fakePrewarm({ config: { prewarm: { maxConcurrency: 2 } } });
		fake.warm.request(taskOf("a"));
		fake.warm.request(taskOf("b"));
		await tick();

		await fake.rejectNext(new Error("backend down"));
		await fake.releaseNext(RECORD);

		expect(fake.warm.state("a")).toBe("failed");
		expect(fake.warm.state("b")).toBe("ready");
		expect(fake.warm.record("a")).toBeUndefined();
		expect(fake.warm.record("b")).toEqual(RECORD);
		expect(fake.writes.map((task) => task.key)).toEqual(["b"]);
	});
});

describe("wiring with the real summarizer and cold page", () => {
	it("round-trips a prewarmed record through the cold page without a cast", async () => {
		const agentDir = await mkdtemp(join(tmpdir(), "prewarm-wiring-"));
		const config = configWith({
			summarizer: { toolMode: "programmatic", phaseMode: "programmatic" },
		});
		const summarizer = createSummarizer({
			config,
			complete: async () => "",
			now: () => 0,
		});
		const page: PageTarget = {
			agentDir,
			sessionId: "s1",
			kind: "entry",
			entryId: "e1-aaaa",
			content: "m0",
		};

		try {
			const warm = createPrewarm({
				config,
				summarize: async (task, signal) => {
					const result = await summarizer.summarize({
						side: task.side,
						messages: [...task.messages],
						signal,
					});
					if (result.outcome !== "ok") throw new Error(result.outcome);
					return result.record;
				},
				readCache: (task) => readSummary(task.page),
				writeCache: async (task, record) => {
					await writeSummary(task.page, record);
				},
			});

			expect(warm.request(taskOf("e1-aaaa", { page }))).toBe("started");
			await warm.pending();

			expect(warm.state("e1-aaaa")).toBe("ready");
			expect(parseStoredRecord(await readSummary(page))).toEqual(
				warm.record("e1-aaaa"),
			);
			expect(warm.record("e1-aaaa")?.facts).toEqual(["head: m0"]);
		} finally {
			await rm(agentDir, { recursive: true, force: true });
		}
	});
});
