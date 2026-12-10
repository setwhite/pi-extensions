import { join } from "node:path";
import { readRunMeta } from "pi-herdr-subagents-lite/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
	type CliEnv,
	cleanupCli,
	cliEnv,
	firstRunKey,
} from "./support/cli-env.ts";
import { testMeta } from "./support/cli-meta.ts";
import { writeResult } from "./support/result.ts";

const CWD = "/work/repo";
const CONFIG = { interruptGraceMs: 5000 };

async function waitForAgent(env: CliEnv, run: Promise<number>): Promise<void> {
	await Promise.race([
		env.fake.whenWaiting(),
		run.then((code) => {
			const output = [...env.out, ...env.err].join("\n");
			throw new Error(
				`CLI exited with code ${code} before waitAgent:\n${output}`,
			);
		}),
	]);
	expect(env.fake.pendingWaits()).toBe(1);
}

afterEach(async () => {
	await cleanupCli();
});

describe("steer across processes", () => {
	it("takes over a running run and lets the old waiter yield", async () => {
		const owner = cliEnv({ cwd: CWD, config: CONFIG });
		const runA = owner.run([
			"spawn",
			"--id",
			"alpha",
			"--objective",
			"第一回合",
		]);
		await waitForAgent(owner, runA);
		const before = await readRunMeta(
			join(owner.runsDir, `${await firstRunKey(owner.runsDir)}`),
		);

		const steered = cliEnv({
			root: owner.root,
			cwd: CWD,
			config: CONFIG,
		});
		steered.fake.setAgentStatus("working");
		const runB = steered.run(["steer", "alpha", "--message", "改成 B 方案"]);
		await waitForAgent(steered, runB);

		const taken = await readRunMeta(before?.runDir ?? "");
		expect(taken?.generation).toBe((before?.generation ?? 0) + 1);
		expect(taken?.status).toBe("interrupting");
		expect(steered.fake.calls).toContain("sendKeys");

		await writeResult(before?.runDir ?? "", {
			seq: 1,
			state: "turn_end",
			text: "被中断的半回合",
		});
		owner.fake.resolveWait("idle");

		expect(await runA).toBe(0);
		expect(owner.out.join("\n")).toContain("[subagent alpha] superseded");
		expect(owner.fake.closedPanes).toEqual([]);
		const afterA = await readRunMeta(before?.runDir ?? "");
		expect(afterA?.generation).toBe(taken?.generation);
		expect(afterA?.status).toBe("interrupting");

		steered.fake.resolveWait("idle");
		await waitForAgent(steered, runB);
		expect(steered.fake.prompts.join("\n")).toContain("改成 B 方案");
		const resumed = await readRunMeta(before?.runDir ?? "");
		expect(resumed?.status).toBe("running");
		expect(resumed?.generation).toBe((taken?.generation ?? 0) + 1);

		await writeResult(before?.runDir ?? "", {
			seq: 2,
			state: "turn_end",
			text: "B 方案完成",
		});
		steered.fake.resolveWait("idle");

		expect(await runB).toBe(0);
		const stdout = steered.out.join("\n");
		expect(stdout).toContain("[subagent alpha] done");
		expect(stdout).toContain("B 方案完成");
		expect(stdout).toContain(join(before?.runDir ?? "", "output-2.md"));
	});

	it("delivers the new prompt before --no-wait returns", async () => {
		const owner = cliEnv({ cwd: CWD, config: CONFIG });
		const runA = owner.run([
			"spawn",
			"--id",
			"alpha",
			"--objective",
			"第一回合",
		]);
		await waitForAgent(owner, runA);
		const before = await readRunMeta(
			join(owner.runsDir, `${await firstRunKey(owner.runsDir)}`),
		);

		const steered = cliEnv({
			root: owner.root,
			cwd: CWD,
			config: CONFIG,
		});
		steered.fake.setAgentStatus("working");
		const runB = steered.run([
			"steer",
			"alpha",
			"--message",
			"新指令",
			"--no-wait",
		]);
		await waitForAgent(steered, runB);

		await writeResult(before?.runDir ?? "", {
			seq: 1,
			state: "turn_end",
			text: "被中断的半回合",
		});
		steered.fake.resolveWait("idle");

		expect(await runB).toBe(0);
		expect(steered.fake.prompts.join("\n")).toContain("新指令");
		expect(steered.out.join("\n")).toContain("[subagent alpha] running");
		const after = await readRunMeta(before?.runDir ?? "");
		expect(after?.status).toBe("running");
		expect(after?.generation).toBe((before?.generation ?? 0) + 2);
		expect(steered.fake.closedPanes).toEqual([]);

		owner.fake.resolveWait("idle");
		expect(await runA).toBe(0);
	});

	it("prints the failed envelope instead of hanging when reopen fails", async () => {
		const env = cliEnv({ cwd: CWD, config: { interruptGraceMs: 120 } });
		const meta = testMeta({
			runsDir: env.runsDir,
			id: "dead",
			cwd: env.cwd,
			status: "running",
			paneId: "w1:p1",
		});
		await env.writeMeta(meta);
		env.fake.setAgentStatus("working");
		env.fake.failPaneCreate();

		const code = await env.run([
			"steer",
			"dead",
			"--message",
			"新指令",
			"--no-wait",
		]);

		expect(code).toBe(0);
		expect(env.out.join("\n")).toContain("[subagent dead] failed");
		expect(env.fake.prompts).toEqual([]);
		const after = await readRunMeta(join(env.runsDir, meta.runKey));
		expect(after?.status).toBe("failed");
	});
});
