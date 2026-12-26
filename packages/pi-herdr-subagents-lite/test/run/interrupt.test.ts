import { afterEach, describe, expect, it, vi } from "vitest";
import { HerdrError } from "../../src/herdr/index.ts";
import { cleanupRuns, setupRun, writeResult } from "../support/run-env.ts";

afterEach(async () => {
	await cleanupRuns();
});

describe("interrupt fallback", () => {
	it("never resends instructions into the original busy pane if close failed", async () => {
		const { service, fake, batches } = setupRun({
			interruptGraceMs: 30,
			wrapClient: (client) => ({
				...client,
				async closePane() {
					throw new Error("busy");
				},
			}),
		});
		await service.spawn({ id: "alpha", objective: "x" });
		fake.setAgentStatus("working");
		await service.steer("alpha", "must not deliver");
		await vi.waitFor(() => expect(batches[0]?.[0]?.status).toBe("failed"));
		expect(fake.prompts).toHaveLength(1);
		expect(fake.tabs).toHaveLength(1);
		service.shutdown();
	});
	it("reopens the pane from the watch loop when a busy child ignores esc past the grace", async () => {
		const { service, fake, problems } = setupRun({
			interruptGraceMs: 30,
			workspaceId: "wA",
		});
		await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));
		fake.setAgentStatus("working");

		await expect(service.steer("alpha", "go left")).resolves.toEqual({
			id: "alpha",
			status: "interrupting",
		});
		expect(fake.calls).toContain("sendKeys");

		await vi.waitFor(() => expect(fake.tabs).toHaveLength(2), {
			timeout: 2000,
		});
		await vi.waitFor(() => expect(fake.prompts.at(-1)).toContain("go left"));
		// 再等一个 grace 窗口：重开后截止时刻必须清掉，不能自己和自己抢着二次重开。
		await new Promise((resolve) => setTimeout(resolve, 80));
		expect(fake.tabs).toHaveLength(2);
		expect(fake.closedPanes).toEqual(["w1:p1"]);
		expect(fake.tabs.map((tab) => tab.workspaceId)).toEqual(["wA", "wA"]);
		expect(service.inspect("alpha")[0]?.status).toBe("running");
		expect(problems.join(" ")).toContain("interrupt");
		service.shutdown();
	});

	it("never replays a queued prompt when its acknowledgement is lost", async () => {
		const { service, fake, problems } = setupRun({
			interruptGraceMs: 5000,
			wrapClient: (client) => ({
				...client,
				async prompt(target, text) {
					await client.prompt(target, text);
					if (text === "continue") {
						throw new HerdrError("herdr_disconnected", "reply lost");
					}
				},
			}),
		});
		await service.spawn({ id: "alpha", objective: "x" });
		await service.steer("alpha", "continue");
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(2));
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(problems.length).toBeGreaterThan(0));
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));
		expect(fake.prompts).toHaveLength(2);
		expect(fake.tabs).toHaveLength(1);
		expect(fake.closedPanes).toEqual([]);
		service.shutdown();
	});

	it("reopens and resubmits when the connection drops before the queued prompt", async () => {
		const { service, fake, batches, problems } = setupRun({
			interruptGraceMs: 5000,
		});
		const spawned = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));
		fake.setAgentStatus("working");
		await service.steer("alpha", "continue here");
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(2));
		vi.spyOn(fake.client, "getAgent").mockRejectedValueOnce(
			new HerdrError("herdr_disconnected", "socket closed"),
		);

		fake.resolveWait("idle");
		await vi.waitFor(() => expect(fake.tabs).toHaveLength(2));
		await vi.waitFor(() =>
			expect(fake.prompts.at(-1)).toContain("continue here"),
		);
		expect(fake.closedPanes).toEqual(["w1:p1"]);
		expect(fake.agents.at(-1)?.args).toContain(spawned.sessionFile);
		expect(service.inspect("alpha")[0]?.status).toBe("running");
		expect(batches).toHaveLength(0);
		expect(problems.join(" ")).toContain("steer");

		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));
		await writeResult(spawned.runDir, {
			seq: 2,
			state: "turn_end",
			text: "delivered",
		});
		fake.resolveWait("idle");

		await vi.waitFor(() => expect(batches).toHaveLength(1));
		expect(batches[0]?.[0]).toMatchObject({
			status: "done",
			summary: "delivered",
		});
		service.shutdown();
	});

	it("reopens a finished run on its own session", async () => {
		const { service, fake, batches } = setupRun();
		const spawned = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));
		await writeResult(spawned.runDir, {
			seq: 1,
			state: "turn_end",
			text: "first",
		});
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(batches).toHaveLength(1));

		await expect(service.steer("alpha", "one more thing")).resolves.toEqual({
			id: "alpha",
			status: "running",
		});
		expect(fake.tabs).toHaveLength(2);
		// 续跑必须接着同一条会话：两次启动用的是同一个 session 文件路径。
		expect(fake.agents.map((agent) => agent.args.join(" "))).toEqual([
			expect.stringContaining(spawned.sessionFile),
			expect.stringContaining(spawned.sessionFile),
		]);
		expect(fake.prompts.at(-1)).toContain("one more thing");
		service.shutdown();
	});

	it("keeps watching a resumed run when the steer reply is lost", async () => {
		const { service, fake, batches } = setupRun();
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await writeResult(runDir, { seq: 1, state: "turn_end", text: "first" });
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(batches).toHaveLength(1));
		fake.failNext("prompt", new HerdrError("herdr_timeout", "reply lost"));
		await expect(service.steer("alpha", "continue")).rejects.toMatchObject({
			code: "submission_unconfirmed",
		});
		await writeResult(runDir, { seq: 2, state: "turn_end", text: "second" });
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(batches[1]?.[0]?.summary).toBe("second"));
		service.shutdown();
	});

	it("refuses to revive a run when every slot is taken", async () => {
		const { service, fake, batches } = setupRun({ maxConcurrent: 1 });
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));
		await writeResult(runDir, { seq: 1, state: "turn_end", text: "first" });
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(batches).toHaveLength(1));
		await service.spawn({ id: "beta", objective: "y" });

		await expect(service.steer("alpha", "again")).rejects.toMatchObject({
			code: "max_concurrent",
		});
		service.shutdown();
	});
});
