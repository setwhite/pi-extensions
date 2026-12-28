import { describe, expect, it } from "vitest";
import { writeChildResult } from "../../src/protocol/index.ts";
import { type MainEnv, mainEnv } from "../support/main-env.ts";
import { waitFor } from "../support/pump.ts";

type Result = { isError: boolean; content: Array<{ text: string }> };

function call(env: MainEnv, params: unknown): Promise<Result> {
	const tool = env.tools.at(-1) as unknown as {
		execute(id: string, params: unknown): Promise<Result>;
	};
	return tool.execute("call", params);
}

const start = (env: MainEnv, reason = "startup") =>
	env.fire("session_start", { type: "session_start", reason });
const shutdown = (env: MainEnv, reason: string) =>
	env.fire("session_shutdown", { type: "session_shutdown", reason });

async function started(root?: string): Promise<MainEnv> {
	const env = mainEnv({}, root === undefined ? {} : { root });
	await start(env);
	await call(env, { action: "spawn", id: "alpha", objective: "x" });
	return env;
}

const runDirOf = (env: MainEnv): string =>
	env.fake.tabs[0]?.env.PI_SUBAGENT_RUN_DIR ?? "";

describe("会话与 fleet 的装配", () => {
	it("重载后不等模型调用工具就接回，离开期间的结果照样送达", async () => {
		const before = await started();
		await shutdown(before, "reload");
		expect(before.fake.closedPanes).toEqual([]);
		await writeChildResult(runDirOf(before), {
			state: "turn_end",
			text: "done while away",
		});

		const after = mainEnv({}, { root: before.root });
		await start(after, "reload");
		await waitFor(() => after.fake.pendingWaits() > 0);
		after.fake.resolveWait("idle");
		await waitFor(() => after.messages.length > 0);
		const content = after.messages[0]?.message.content ?? "";
		expect(content).toContain("done while away");
		expect(content).not.toContain("historical");
		await shutdown(after, "quit");
	});

	it("退出后再打开：关掉的子代理不会自己跑起来", async () => {
		const before = await started();
		await shutdown(before, "quit");
		const after = mainEnv({}, { root: before.root });
		await start(after);
		expect(after.fake.calls).toEqual([]);
		const listed = await call(after, { action: "inspect" });
		expect(JSON.parse(listed.content[0]?.text ?? "")).toMatchObject({
			runs: [{ id: "alpha", status: "failed" }],
		});
		await shutdown(after, "quit");
	});

	it("模型看不到会话文件、run 目录和 pane id", async () => {
		const env = await started();
		await writeChildResult(runDirOf(env), { state: "turn_end", text: "hi" });
		const listed = await call(env, { action: "inspect" });
		const [row] = JSON.parse(listed.content[0]?.text ?? "").runs;
		expect(Object.keys(row).sort()).toEqual([
			"cwd",
			"id",
			"latest",
			"output",
			"runningSec",
			"status",
		]);
		await shutdown(env, "quit");
	});

	it("子代理没完，或结果还没送到，就算还有事", async () => {
		const env = mainEnv({ aggregateWindowMs: 50 });
		await start(env);
		expect(env.pending()).toBe(false);
		await call(env, { action: "spawn", id: "alpha", objective: "x" });
		expect(env.pending()).toBe(true);
		await writeChildResult(runDirOf(env), { state: "turn_end", text: "ok" });
		await waitFor(() => env.fake.pendingWaits() > 0);
		env.fake.resolveWait("idle");
		await waitFor(() => env.statuses.at(-1) === undefined);
		expect(env.messages).toEqual([]);
		expect(env.pending()).toBe(true);
		await waitFor(() => env.messages.length > 0);
		expect(env.pending()).toBe(false);
		await shutdown(env, "quit");
	});

	it("状态栏和 /subagents 让人看到排队的子代理", async () => {
		const env = await started();
		await call(env, {
			action: "spawn",
			id: "beta",
			objective: "y",
			after: ["alpha"],
		});
		expect(env.statuses.at(-1)).toBe("subagents: 1 running, 1 queued");
		await env.commands.get("subagents")?.("", env.ctx);
		expect(env.notifications.at(-1)?.message).toMatch(
			/alpha {2}running.*\nbeta {3}queued {2}waiting for alpha/,
		);
		await shutdown(env, "quit");
		expect(env.statuses.at(-1)).toBeUndefined();
	});
});
