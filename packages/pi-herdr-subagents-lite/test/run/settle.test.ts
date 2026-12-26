import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HerdrError } from "../../src/herdr/index.ts";
import { writeChildResult } from "../../src/protocol/index.ts";
import { cleanupRuns, setupRun, writeResult } from "../support/run-env.ts";

afterEach(async () => {
	await cleanupRuns();
});

describe("settle", () => {
	it("fails a malformed result immediately and releases the concurrency slot", async () => {
		const { service, fake, batches } = setupRun({ maxConcurrent: 1 });
		const { runDir } = await service.spawn({ id: "bad", objective: "x" });
		await writeResult(runDir, {
			seq: 1,
			state: "turn_end",
			text: { bad: true },
		});
		fake.resolveWait("idle");
		await vi.waitFor(() =>
			expect(batches[0]?.[0]).toMatchObject({
				status: "failed",
				summary: expect.stringContaining("invalid result.json"),
			}),
		);
		await expect(
			service.spawn({ id: "next", objective: "x" }),
		).resolves.toMatchObject({ status: "running" });
		service.shutdown();
	});
	it("delivers the child summary and closes the pane", async () => {
		const { service, fake, batches } = setupRun();
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		await writeResult(runDir, {
			seq: 1,
			state: "turn_end",
			text: "finished the job",
		});
		fake.resolveWait("idle");

		await vi.waitFor(() => expect(batches).toHaveLength(1));
		expect(batches[0]?.[0]).toEqual({
			id: "alpha",
			status: "done",
			// 投递身份：runKey + seq + status，outbox 按它去重。
			runKey: expect.stringMatching(/^\d{13}-[a-z0-9]{8}-alpha$/),
			seq: 1,
			summary: "finished the job",
			// 非空回复始终带本回合 output 文件指针，短回复也一样。
			paths: { output: join(runDir, "output-1.md") },
		});
		expect(fake.closedPanes).toEqual(["w1:p1"]);
		expect(service.inspect("alpha")[0]?.status).toBe("done");
		service.shutdown();
	});

	it("keeps the pane and forwards the questions when the child asks", async () => {
		const { service, fake, batches } = setupRun();
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		const questions = [
			{ question: "which branch?", options: ["main", "release"] },
		];
		await writeResult(runDir, { seq: 1, state: "needs_input", questions });
		fake.resolveWait("idle");

		await vi.waitFor(() => expect(batches).toHaveLength(1));
		expect(batches[0]?.[0]?.status).toBe("needs_input");
		expect(batches[0]?.[0]?.questions).toEqual(questions);
		expect(fake.closedPanes).toEqual([]);
		service.shutdown();
	});

	it("cuts a long summary and points at the spilled file", async () => {
		const { service, fake, batches } = setupRun();
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		await writeResult(runDir, {
			seq: 1,
			state: "turn_end",
			text: "x".repeat(100),
			output: join(runDir, "output-1.md"),
		});
		fake.resolveWait("idle");

		await vi.waitFor(() => expect(batches).toHaveLength(1));
		const envelope = batches[0]?.[0];
		expect(envelope?.summary).toHaveLength(40);
		expect(envelope?.truncated).toBe(true);
		expect(envelope?.paths.output).toBe(join(runDir, "output-1.md"));
		service.shutdown();
	});

	it("keeps each turn's output file when steer runs another turn", async () => {
		const { service, fake, batches } = setupRun({ interruptGraceMs: 5000 });
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		await writeChildResult(runDir, { state: "turn_end", text: "first" });
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(batches).toHaveLength(1));

		await expect(service.steer("alpha", "more")).resolves.toEqual({
			id: "alpha",
			status: "running",
		});
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		await writeChildResult(runDir, { state: "turn_end", text: "second" });
		fake.resolveWait("idle");
		await vi.waitFor(() => expect(batches).toHaveLength(2));

		expect(await readFile(join(runDir, "output-1.md"), "utf8")).toBe("first");
		expect(await readFile(join(runDir, "output-2.md"), "utf8")).toBe("second");
		expect(batches[1]?.[0]?.paths.output).toBe(join(runDir, "output-2.md"));
		service.shutdown();
	});

	it("fails a structured child error, keeps the pane, and forwards the kind", async () => {
		const { service, fake, batches } = setupRun();
		const { runDir } = await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		await writeResult(runDir, {
			seq: 1,
			state: "error",
			errorKind: "rate_limited",
			errorMessage: "429 Too Many Requests",
		});
		fake.resolveWait("idle");

		await vi.waitFor(() => expect(batches).toHaveLength(1));
		expect(batches[0]?.[0]).toMatchObject({
			id: "alpha",
			status: "failed",
			errorKind: "rate_limited",
			summary: "429 Too Many Requests",
		});
		expect(fake.closedPanes).toEqual([]);
		expect(service.inspect("alpha")[0]?.status).toBe("failed");
		service.shutdown();
	});

	it("reports a paneless child as failed and reopens on steer", async () => {
		const { service, fake, batches } = setupRun();
		await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		fake.rejectWait(
			new HerdrError("agent_not_found", "no agent in pane w1:p1"),
		);

		await vi.waitFor(() => expect(batches).toHaveLength(1));
		expect(batches[0]?.[0]).toMatchObject({ id: "alpha", status: "failed" });
		expect(service.inspect("alpha")[0]?.status).toBe("failed");

		await expect(service.steer("alpha", "continue")).resolves.toEqual({
			id: "alpha",
			status: "running",
		});
		expect(fake.tabs).toHaveLength(2);
		expect(fake.prompts.at(-1)).toContain("continue");
		service.shutdown();
	});

	it("keeps the pane handle when the error does not prove it is gone", async () => {
		const { service, fake, batches } = setupRun();
		await service.spawn({ id: "alpha", objective: "x" });
		await vi.waitFor(() => expect(fake.pendingWaits()).toBe(1));

		fake.rejectWait(
			new HerdrError("herdr_disconnected", "herdr socket closed"),
		);

		await vi.waitFor(() => expect(batches).toHaveLength(1));
		expect(batches[0]?.[0]).toMatchObject({ id: "alpha", status: "failed" });
		await expect(service.steer("alpha", "continue")).resolves.toEqual({
			id: "alpha",
			status: "running",
		});
		expect(fake.tabs).toHaveLength(1);
		expect(fake.prompts.at(-1)).toContain("w1:p1|continue");
		service.shutdown();
	});

	it("fails a child that settles without writing a result", async () => {
		const { service, fake, batches } = setupRun();
		await service.spawn({ id: "alpha", objective: "x" });

		// prompt 之后会有一串「还是 idle」的旧状态；超出容忍窗口就判失败。
		for (let round = 0; round < 12 && batches.length === 0; round++) {
			if (fake.pendingWaits() > 0) {
				fake.resolveWait("idle");
			}
			await new Promise((resolve) => setTimeout(resolve, 30));
		}

		await vi.waitFor(() => expect(batches).toHaveLength(1), { timeout: 3000 });
		expect(batches[0]?.[0]).toMatchObject({ id: "alpha", status: "failed" });
		expect(batches[0]?.[0]?.summary).toContain("without writing result.json");
		service.shutdown();
	});
});
