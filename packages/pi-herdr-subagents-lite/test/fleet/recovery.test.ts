import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hasLiveWork } from "../../src/fleet/index.ts";
import { fleetPath } from "../../src/protocol/index.ts";
import { cleanupFleets, setupFleet } from "../support/fleet-env.ts";
import { waitFor } from "../support/pump.ts";

afterEach(cleanupFleets);

const work = (id: string, extra: object = {}) => ({
	id,
	objective: `do ${id}`,
	...extra,
});

describe("父进程换人", () => {
	it("重载后接着观察，排队的下游照常开始", async () => {
		const before = await setupFleet();
		await before.fleet.spawn(work("a"));
		await before.fleet.spawn(work("b", { after: ["a"] }));
		await before.fleet.shutdown();
		await before.herdr.finish("a", "finished while away");

		const after = await setupFleet({ from: before });
		await after.started("b");
		expect(after.herdr.paneOf("b")?.prompts[0]).toContain(
			"finished while away",
		);
		await after.herdr.finish("b", "ok");
		await after.heard(1);
		expect(after.envelopes[0]).toMatchObject({ id: "b", status: "done" });
		expect(before.envelopes).toEqual([]);
	});

	it("异常退出后子代理也没了：报失败，steer 按原会话重开", async () => {
		const before = await setupFleet();
		await before.fleet.spawn(work("a"));
		await before.fleet.shutdown();
		before.herdr.crash("a");

		const after = await setupFleet({ from: before });
		await after.heard(1);
		expect(after.envelopes[0]).toMatchObject({ id: "a", status: "failed" });
		await after.fleet.steer("a", "continue");
		const [first, second] = after.herdr.panes;
		expect(second?.runDir).toBe(first?.runDir);
	});

	it("正常关闭后恢复：不自动开工，没跑完的可以续", async () => {
		const before = await setupFleet({ maxConcurrent: 1 });
		await before.fleet.spawn(work("a"));
		await before.fleet.spawn(work("b"));
		await expect(before.fleet.close()).resolves.toEqual({ failed: [] });
		expect(before.herdr.openIds()).toEqual([]);
		const saved = JSON.parse(
			readFileSync(join(before.root, "fleet.json"), "utf8"),
		);
		expect(hasLiveWork(saved)).toBe(false);

		const after = await setupFleet({ from: before, maxConcurrent: 2 });
		expect(after.statuses().a).toBe("failed");
		expect(after.envelopes).toEqual([]);
		await after.fleet.steer("a", "continue");
		expect(after.herdr.paneOf("a")?.prompts).toEqual(["continue"]);
	});

	it("同一会话在两个进程里打开：后来的接管，先前的停手", async () => {
		const first = await setupFleet();
		await first.fleet.spawn(work("a"));
		const second = await setupFleet({ from: first });
		await second.herdr.finish("a", "ok");
		await second.heard(1);
		await waitFor(() => first.problems.length > 0);
		expect(first.envelopes).toEqual([]);
		expect(first.problems[0]).toContain("another pi process");
	});
});

describe("树", () => {
	it("上级的 pane 关掉，孙代逐层回收", async () => {
		const root = await setupFleet();
		await root.fleet.spawn(work("lead", { subagents: 5 }));
		const lead = root.herdr.paneOf("lead");
		const nested = await setupFleet({
			from: root,
			file: fleetPath(lead?.runDir ?? ""),
		});
		await nested.fleet.spawn(work("mid", { subagents: 2 }));
		const deep = await setupFleet({
			from: root,
			file: fleetPath(root.herdr.paneOf("mid")?.runDir ?? ""),
		});
		await deep.fleet.spawn(work("leaf"));
		await expect(root.fleet.inspect("lead")).resolves.toMatchObject([
			{ children: [{ id: "mid", status: "running" }] },
		]);
		expect(root.herdr.openIds()).toEqual(["lead", "mid", "leaf"]);

		root.herdr.crash("lead");
		await waitFor(() => root.herdr.openIds().length === 0);
	});

	it("子代理在等孙代时不算完成，之后的回合才算", async () => {
		const { fleet, herdr, envelopes, heard, statuses } = await setupFleet();
		await fleet.spawn(work("lead", { subagents: 2 }));
		await herdr.finish("lead", "delegated", "waiting");
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(statuses().lead).toBe("running");
		expect(envelopes).toEqual([]);

		const pane = herdr.paneOf("lead");
		await herdr.client.prompt(pane?.id ?? "", "[subagent x] done");
		await herdr.finish("lead", "merged");
		await heard(1);
		expect(envelopes[0]).toMatchObject({ status: "done", summary: "merged" });
	});

	it("两个上级可以用同一个 id", async () => {
		const root = await setupFleet();
		await root.fleet.spawn(work("worker"));
		const nested = await setupFleet({
			from: root,
			file: join(root.root, "nested", "fleet.json"),
		});
		await expect(nested.fleet.spawn(work("worker"))).resolves.toMatchObject({
			status: "running",
		});
	});
});
