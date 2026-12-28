import { afterEach, describe, expect, it } from "vitest";
import { cleanupFleets, setupFleet } from "../support/fleet-env.ts";
import { waitFor } from "../support/pump.ts";

afterEach(cleanupFleets);

const work = (id: string, extra: object = {}) => ({
	id,
	objective: `do ${id}`,
	...extra,
});

describe("流水线", () => {
	it("上游完成才启动下游，结果直接进下游提示，父代理只听到最后一步", async () => {
		const { fleet, herdr, envelopes, heard, started } = await setupFleet();
		await fleet.spawn(work("plan"));
		const second = await fleet.spawn(work("build", { after: ["plan"] }));

		expect(second).toEqual({
			id: "build",
			status: "queued",
			waitingFor: ["plan"],
		});
		expect(herdr.paneOf("build")).toBeUndefined();

		await herdr.finish("plan", "use sqlite");
		await started("build");
		const prompt = herdr.paneOf("build")?.prompts[0] ?? "";
		expect(prompt).toContain("do build");
		expect(prompt).toContain("## plan\nuse sqlite");
		expect(prompt).toMatch(/full text: .*output-1\.md/);
		expect(envelopes).toEqual([]);

		await herdr.finish("build", "shipped");
		await heard(1);
		expect(envelopes).toHaveLength(1);
		expect(envelopes[0]).toMatchObject({
			id: "build",
			status: "done",
			summary: "shipped",
			inputs: [{ id: "plan", output: expect.stringContaining("output-1.md") }],
		});
	});

	it("长结果截断，下游拿到全文路径", async () => {
		const { fleet, herdr, started } = await setupFleet();
		await fleet.spawn(work("scan"));
		await fleet.spawn(work("sum", { after: ["scan"] }));
		await herdr.finish("scan", "x".repeat(500));
		await started("sum");
		const prompt = herdr.paneOf("sum")?.prompts[0] ?? "";
		expect(prompt).not.toContain("x".repeat(201));
		expect(prompt).toMatch(/truncated; full text: /);
	});
});

describe("扇入", () => {
	it("等齐所有上游才汇总", async () => {
		const { fleet, herdr, envelopes, heard, started } = await setupFleet();
		await Promise.all(["a", "b", "c"].map((id) => fleet.spawn(work(id))));
		await fleet.spawn(work("merge", { after: ["a", "b", "c"] }));

		await herdr.finish("a", "alpha");
		await herdr.finish("c", "gamma");
		await waitFor(() => fleet.rows()[3]?.waitingFor?.length === 1);
		expect(fleet.rows()[3]).toMatchObject({
			status: "queued",
			waitingFor: ["b"],
		});
		await herdr.finish("b", "beta");
		await started("merge");
		const prompt = herdr.paneOf("merge")?.prompts[0] ?? "";
		for (const part of ["## a\nalpha", "## b\nbeta", "## c\ngamma"])
			expect(prompt).toContain(part);

		await herdr.finish("merge", "all");
		await heard(1);
		expect(envelopes.map(({ id }) => id)).toEqual(["merge"]);
	});

	it("同一条消息里并行派出的整张图也能连上", async () => {
		const { fleet, statuses } = await setupFleet();
		await Promise.all([
			fleet.spawn(work("a")),
			fleet.spawn(work("b", { after: ["a"] })),
			fleet.spawn(work("c", { after: ["b"] })),
		]);
		expect(statuses()).toEqual({ a: "running", b: "queued", c: "queued" });
	});
});

describe("回环", () => {
	it("写、评、改可以一次排好，改的人沿用原会话", async () => {
		const { fleet, herdr, envelopes, heard } = await setupFleet();
		await fleet.spawn(work("impl"));
		await fleet.spawn(work("review", { after: ["impl"] }));
		await expect(
			fleet.steer("impl", "fix the findings", ["review"]),
		).resolves.toMatchObject({ status: "queued" });
		await fleet.steer("review", "check again", ["impl"]);

		await herdr.finish("impl", "v1");
		await herdr.finish("review", "missing test");
		await waitFor(
			() => herdr.paneOf("impl")?.prompts[0]?.includes("missing test") === true,
		);
		expect(herdr.paneOf("impl")?.prompts[0]).toContain("fix the findings");
		await herdr.finish("impl", "v2");
		await waitFor(
			() => herdr.paneOf("review")?.prompts[0]?.includes("v2") === true,
		);
		await herdr.finish("review", "looks good");
		await heard(1);
		expect(envelopes.map(({ id, summary }) => [id, summary])).toEqual([
			["review", "looks good"],
		]);
	});

	it("steer 自己可以排在当前回合后面，不打断它", async () => {
		const { fleet, herdr, envelopes, heard } = await setupFleet();
		await fleet.spawn(work("a"));
		await expect(fleet.steer("a", "then this", ["a"])).resolves.toMatchObject({
			status: "queued",
			waitingFor: ["a"],
		});
		expect(herdr.paneOf("a")?.status).toBe("working");
		await herdr.finish("a", "first");
		await waitFor(
			() => herdr.paneOf("a")?.prompts[0]?.includes("then this") === true,
		);
		await herdr.finish("a", "second");
		await heard(1);
		expect(envelopes.map(({ summary }) => summary)).toEqual(["second"]);
	});
});

describe("边的校验", () => {
	it("只能指向已有的子代理，所以画不出环", async () => {
		const { fleet, statuses } = await setupFleet();
		await expect(
			fleet.spawn(work("a", { after: ["b"] })),
		).rejects.toMatchObject({ code: "unknown_id" });
		expect(statuses()).toEqual({});
	});

	it("失败的回合续跑时不能再加边，否则会和等它的人互相等", async () => {
		const { fleet, herdr, heard } = await setupFleet();
		await fleet.spawn(work("a"));
		await fleet.spawn(work("b", { after: ["a"] }));
		await herdr.finish("a", "429", "error");
		await heard(1);
		await expect(fleet.steer("a", "x", ["b"])).rejects.toMatchObject({
			code: "invalid_params",
		});
	});

	it("@id 用对方的工作树，对方没就绪时要求写进 after", async () => {
		const { fleet, herdr, started } = await setupFleet();
		await fleet.spawn(work("plan"));
		await fleet.spawn(work("impl", { worktree: true, after: ["plan"] }));
		await expect(
			fleet.spawn(work("early", { cwd: "@impl" })),
		).rejects.toMatchObject({ code: "invalid_params" });
		await fleet.spawn(work("review", { cwd: "@impl", after: ["impl"] }));
		await herdr.finish("plan", "ok");
		await herdr.finish("impl", "ok");
		await started("review");
		expect(herdr.paneOf("review")?.cwd).toContain("impl");
		await expect(
			fleet.stop("impl", { removeWorktree: true }),
		).rejects.toMatchObject({ code: "worktree_in_use" });
	});
});
