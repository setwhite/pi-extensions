import { afterEach, describe, expect, it } from "vitest";
import { HerdrError, type StartAgentInput } from "../../src/herdr/index.ts";
import { type StartSeam, startAgentWhenReady } from "../../src/run/start.ts";
import { cleanupRuns, setupRun } from "../support/run-env.ts";

const INPUT: StartAgentInput = {
	name: "alpha",
	paneId: "w1:p1",
	args: ["--session", "s.jsonl"],
	kind: "pi",
};

const busy = (): HerdrError =>
	new HerdrError("agent_pane_busy", "pane w1:p1 is not an available shell");

interface Harness {
	seam: StartSeam;
	/** 假时钟：delay 只推进它，测试不真睡。 */
	clock: { now: number };
	/** 每拍放行一次钩子，计数用。 */
	starts: { count: number };
}

/** startAgent 按队列回放结果：Error 抛出去，"ok" 表示成功。 */
function harness(queue: Array<Error | "ok">): Harness {
	const clock = { now: 0 };
	const starts = { count: 0 };
	const seam: StartSeam = {
		client: {
			async startAgent() {
				starts.count += 1;
				const next = queue.shift();
				if (next instanceof Error) {
					throw next;
				}
			},
		},
		now: () => clock.now,
		delay: async (ms: number) => {
			clock.now += ms;
		},
	};
	return { seam, clock, starts };
}

afterEach(async () => {
	await cleanupRuns();
});

describe("startAgentWhenReady", () => {
	it("retries agent_pane_busy after a 100ms backoff until it sticks", async () => {
		const env = harness([busy(), busy(), "ok"]);

		await startAgentWhenReady(env.seam, INPUT);

		expect(env.starts.count).toBe(3);
		expect(env.clock.now).toBe(200);
	});

	it("passes other start errors straight through", async () => {
		const env = harness([new HerdrError("agent_not_ready", "still starting")]);

		await expect(startAgentWhenReady(env.seam, INPUT)).rejects.toMatchObject({
			code: "agent_not_ready",
		});
		expect(env.starts.count).toBe(1);
	});

	it("gives up once the 5s budget is spent", async () => {
		const env = harness(Array.from({ length: 60 }, busy));

		await expect(startAgentWhenReady(env.seam, INPUT)).rejects.toMatchObject({
			code: "agent_pane_busy",
		});
		expect(env.clock.now).toBeGreaterThanOrEqual(5_000);
		expect(env.starts.count).toBe(51);
	});

	it("stops retrying as soon as the caller is aborted", async () => {
		const env = harness([busy(), busy(), "ok"]);

		// 第一拍之后被 stop：退避回来的那一拍只查取消，不再起 agent。
		await startAgentWhenReady(env.seam, INPUT, () => env.starts.count > 0);

		expect(env.starts.count).toBe(1);
		expect(env.clock.now).toBe(100);
	});

	it("keeps a spawn alive when the fresh shell reports busy once", async () => {
		const { service, fake } = setupRun();
		fake.failNext("startAgent", busy());

		const spawned = await service.spawn({ id: "alpha", objective: "x" });

		expect(spawned.status).toBe("running");
		expect(fake.calls.filter((call) => call === "startAgent")).toHaveLength(2);
		expect(fake.prompts).toHaveLength(1);
		service.shutdown();
	});
});
