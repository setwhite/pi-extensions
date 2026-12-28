import { afterEach, describe, expect, it } from "vitest";
import { cleanupFleets, setupFleet } from "../support/fleet-env.ts";
import { waitFor } from "../support/pump.ts";

afterEach(cleanupFleets);

const work = (id: string, extra: object = {}) => ({
	id,
	objective: `do ${id}`,
	...extra,
});

describe("上游没完成", () => {
	it.each(["error", "needs_input"] as const)(
		"%s 时下游继续等，父代理知道卡住了谁，续跑成功后下游照常开始",
		async (state) => {
			const { fleet, herdr, envelopes, heard, started, statuses } =
				await setupFleet();
			await fleet.spawn(work("a"));
			await fleet.spawn(work("b", { after: ["a"] }));
			await herdr.finish("a", "which one?", state);
			await heard(1);
			expect(envelopes[0]).toMatchObject({ id: "a", blocking: ["b"] });
			expect(statuses().b).toBe("queued");

			await fleet.steer("a", "carry on");
			await herdr.finish("a", "ok now");
			await started("b");
			expect(herdr.paneOf("b")?.prompts[0]).toContain("ok now");
			expect(envelopes).toHaveLength(1);
		},
	);

	it("停掉上游，等它的整条链一起取消，无关的不受影响", async () => {
		const { fleet, statuses } = await setupFleet();
		await fleet.spawn(work("a"));
		await fleet.spawn(work("b", { after: ["a"] }));
		await fleet.spawn(work("c", { after: ["b"] }));
		await fleet.spawn(work("other"));
		await expect(fleet.stop("a")).resolves.toMatchObject({
			status: "cancelled",
			alsoCancelled: ["b", "c"],
		});
		expect(statuses()).toEqual({
			a: "cancelled",
			b: "cancelled",
			c: "cancelled",
			other: "running",
		});
	});

	it("取消返工回合不影响已经完成的会话", async () => {
		const { fleet, herdr, heard, statuses } = await setupFleet();
		await fleet.spawn(work("impl"));
		await fleet.spawn(work("review", { after: ["impl"] }));
		await fleet.steer("impl", "fix", ["review"]);
		await herdr.finish("impl", "v1");
		await waitFor(() => statuses().review === "running");
		await expect(fleet.stop("review")).resolves.toMatchObject({
			alsoCancelled: ["impl"],
		});
		expect(statuses().impl).toBe("done");
		await fleet.steer("impl", "one more thing");
		await herdr.finish("impl", "v2");
		await heard(1);
	});
});

describe("启动失败", () => {
	it("调用方在等：直接报错，已挂上的下游一起取消，id 可以重用", async () => {
		const { fleet, herdr, envelopes, statuses } = await setupFleet();
		herdr.failTab(new Error("no space"));
		const first = fleet.spawn(work("a"));
		const second = fleet.spawn(work("b", { after: ["a"] }));
		await expect(first).rejects.toMatchObject({
			code: "spawn_failed",
			message: expect.stringContaining("Also cancelled: b"),
		});
		await second;
		expect(envelopes).toEqual([]);
		await fleet.spawn(work("a"));
		expect(statuses()).toEqual({ a: "running", b: "cancelled" });
	});

	it("排队后才失败：当作结算通知父代理", async () => {
		const { fleet, herdr, envelopes, heard } = await setupFleet();
		await fleet.spawn(work("a"));
		await fleet.spawn(work("b", { after: ["a"] }));
		herdr.failTab(new Error("no space"));
		await herdr.finish("a", "ok");
		await heard(1);
		expect(envelopes[0]).toMatchObject({
			id: "b",
			status: "cancelled",
			summary: expect.stringContaining("no space"),
		});
	});

	it("返工消息没送到：续跑时连同上游结果一起补送", async () => {
		const { fleet, herdr, envelopes, heard } = await setupFleet();
		await fleet.spawn(work("impl"));
		await fleet.spawn(work("review", { after: ["impl"] }));
		await fleet.steer("impl", "fix the findings", ["review"]);
		await herdr.finish("impl", "v1");
		await waitFor(() => herdr.paneOf("review")?.status === "working");
		await waitFor(() => herdr.paneOf("impl")?.open === false);
		herdr.failTab(new Error("busy"));
		await herdr.finish("review", "missing test");
		await heard(1);
		expect(envelopes[0]).toMatchObject({ id: "impl", status: "failed" });

		await fleet.steer("impl", "try again");
		const prompt = herdr.paneOf("impl")?.prompts[0] ?? "";
		for (const part of ["fix the findings", "missing test", "try again"])
			expect(prompt).toContain(part);
	});
});

describe("名额", () => {
	it("满了就排队，空出来按先后顺序补上", async () => {
		const { fleet, herdr, statuses } = await setupFleet({ maxConcurrent: 1 });
		await fleet.spawn(work("a"));
		await expect(fleet.spawn(work("b"))).resolves.toEqual({
			id: "b",
			status: "queued",
			waitingFor: [],
		});
		await fleet.spawn(work("c"));
		await herdr.finish("a", "ok");
		await waitFor(() => statuses().b === "running");
		expect(statuses()).toMatchObject({ a: "done", c: "queued" });
	});

	it("分出去的名额也算占用，要得多的不会被小任务插队饿死", async () => {
		const { fleet, herdr, launches, statuses } = await setupFleet({
			maxConcurrent: 4,
		});
		await fleet.spawn(work("a"));
		await fleet.spawn(work("lead", { subagents: 3 }));
		await fleet.spawn(work("small"));
		expect(statuses()).toEqual({
			a: "running",
			lead: "queued",
			small: "queued",
		});
		await herdr.finish("a", "ok");
		await waitFor(() => statuses().lead === "running");
		expect(launches.at(-1)).toMatchObject({ id: "lead", slots: 3 });
		expect(statuses().small).toBe("queued");
		await expect(
			fleet.spawn(work("huge", { subagents: 4 })),
		).rejects.toMatchObject({ code: "invalid_params" });
	});

	it("排队中的子代理收到的补充说明并进首个任务", async () => {
		const { fleet, herdr, started } = await setupFleet({ maxConcurrent: 1 });
		await fleet.spawn(work("a"));
		await fleet.spawn(work("b"));
		await fleet.steer("b", "in Go");
		await herdr.finish("a", "ok");
		await started("b");
		expect(herdr.paneOf("b")?.prompts).toHaveLength(1);
		expect(herdr.paneOf("b")?.prompts[0]).toContain("in Go");
	});
});
