import { listRunMetas, readRunMeta } from "pi-herdr-subagents-lite/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanupCli, cliEnv } from "./support/cli-env.ts";
import { testMeta } from "./support/cli-meta.ts";
import { writeResult } from "./support/result.ts";

const CWD = "/work/repo";

afterEach(async () => {
	await cleanupCli();
});

describe("wait", () => {
	it("prints one stalled line and keeps waiting for the turn", async () => {
		const env = cliEnv({ cwd: CWD, config: { stallWarnMs: 30 } });
		await env.run([
			"spawn",
			"--id",
			"alpha",
			"--objective",
			"慢任务",
			"--no-wait",
		]);
		const [meta] = await listRunMetas(env.runsDir);
		env.panes.push({
			paneId: meta?.paneId ?? "",
			agentStatus: "working",
		});

		const waiting = env.run(["wait", "alpha"]);
		await vi.waitFor(() => expect(env.out.join("\n")).toContain("(stalled"));
		expect(env.out.join("\n")).toMatch(
			/\[subagent alpha\] running \(stalled, runKey: .+, silent \d+s; pane still open\)/,
		);

		await writeResult(meta?.runDir ?? "", {
			seq: 1,
			state: "turn_end",
			text: "慢工出细活",
		});
		// waitAgent 每 stallWarnMs 超时一次，先查再结算是两次 tick，
		// 可能落在两次注册之间；同一次回调里做完则不会被定时器插入。
		await vi.waitFor(() => {
			if (env.fake.pendingWaits() === 0) throw new Error("no pending wait");
			env.fake.resolveWait("idle");
		});

		expect(await waiting).toBe(0);
		expect(env.out.join("\n")).toContain("[subagent alpha] done");
		expect(env.out.join("\n")).toContain("慢工出细活");
	});

	it("renders a finished run without touching the pane", async () => {
		const env = cliEnv({ cwd: CWD });
		const meta = testMeta({
			runsDir: env.runsDir,
			id: "finished",
			cwd: CWD,
			status: "done",
			seq: 1,
		});
		await env.writeMeta(meta);
		await writeResult(meta.runDir, {
			seq: 1,
			state: "turn_end",
			text: "早就完成",
		});

		expect(await env.run(["wait", meta.runKey])).toBe(0);

		const stdout = env.out.join("\n");
		expect(stdout).toContain("[subagent finished] done");
		expect(stdout).toContain("早就完成");
		expect(env.fake.calls).not.toContain("waitAgent");
		expect(env.fake.calls).not.toContain("createTab");
		expect(env.fake.calls).not.toContain("startAgent");
	});

	it("a SIGINT only closes the connection, never the child pane", async () => {
		const env = cliEnv({ cwd: CWD });
		env.run(["spawn", "--id", "alpha", "--objective", "长任务"]);
		await vi.waitFor(() => expect(env.fake.pendingWaits()).toBe(1));
		const [meta] = await listRunMetas(env.runsDir);

		env.trigger("SIGINT");

		expect(env.exits).toEqual([130]);
		expect(env.fake.closedPanes).toEqual([]);
		const after = await readRunMeta(meta?.runDir ?? "");
		expect(after?.status).toBe("running");
	});
});
