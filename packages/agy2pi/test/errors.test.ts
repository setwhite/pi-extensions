import { listRunMetas } from "pi-herdr-subagents-lite/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanupCli, cliEnv } from "./support/cli-env.ts";
import { testMeta } from "./support/cli-meta.ts";
import { writeResult } from "./support/result.ts";

const CWD = "/work/repo";

afterEach(async () => {
	await cleanupCli();
});

describe("error paths", () => {
	it("renders a rate_limited failure and still exits 0", async () => {
		const env = cliEnv({ cwd: CWD });
		const run = env.run([
			"spawn",
			"--id",
			"alpha",
			"--objective",
			"会失败的任务",
		]);
		await vi.waitFor(() => expect(env.fake.pendingWaits()).toBe(1));
		const [meta] = await listRunMetas(env.runsDir);

		await writeResult(meta?.runDir ?? "", {
			seq: 1,
			state: "error",
			errorKind: "rate_limited",
			errorMessage: "429 too many requests",
		});
		env.fake.resolveWait("idle");

		expect(await run).toBe(0);
		const stdout = env.out.join("\n");
		expect(stdout).toContain("[subagent alpha] failed");
		expect(stdout).toContain("429 too many requests");
		expect(stdout).toContain("rate_limited");
	});

	it("reports not_in_herdr outside a herdr pane", async () => {
		const env = cliEnv({ cwd: CWD, socket: null });

		const code = await env.run([
			"spawn",
			"--id",
			"alpha",
			"--objective",
			"没有 herdr",
		]);

		expect(code).toBe(1);
		expect(env.err.join("\n")).toContain("not_in_herdr");
	});

	it("does not count a zombie run against maxConcurrent", async () => {
		const env = cliEnv({ config: { maxConcurrent: 1 } });
		await env.writeMeta(
			testMeta({
				runsDir: env.runsDir,
				id: "zombie",
				cwd: env.cwd,
				status: "running",
				paneId: "w1:p9",
			}),
		);

		const code = await env.run([
			"spawn",
			"--id",
			"fresh",
			"--objective",
			"新任务",
			"--no-wait",
		]);

		expect(code).toBe(0);
		expect(env.out.join("\n")).toContain("[subagent fresh] running");
	});

	it("treats needs_input as an active duplicate", async () => {
		const env = cliEnv();
		await env.writeMeta(
			testMeta({
				runsDir: env.runsDir,
				id: "ask1",
				cwd: env.cwd,
				status: "needs_input",
				paneId: "w1:p1",
			}),
		);
		env.panes.push({ paneId: "w1:p1", agentStatus: "blocked" });

		const code = await env.run([
			"spawn",
			"--id",
			"ask1",
			"--objective",
			"第二个",
			"--no-wait",
		]);

		expect(code).toBe(1);
		expect(env.err.join("\n")).toContain("duplicate_id");
	});

	it("rejects a duplicate id that is still alive in the same cwd", async () => {
		const env = cliEnv();
		await env.writeMeta(
			testMeta({
				runsDir: env.runsDir,
				id: "dup",
				cwd: env.cwd,
				status: "running",
				paneId: "w1:p1",
			}),
		);
		env.panes.push({ paneId: "w1:p1", agentStatus: "working" });

		const code = await env.run([
			"spawn",
			"--id",
			"dup",
			"--objective",
			"重名任务",
		]);

		expect(code).toBe(1);
		expect(env.err.join("\n")).toContain("duplicate_id");
	});
});
