import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type CliEnv, cleanupCli, cliEnv } from "./support/cli-env.ts";
import { type TestMetaInput, testMeta } from "./support/cli-meta.ts";
import { writeResult } from "./support/result.ts";

/** runtime 会把 cwd 规范化，测试写盘的 cwd 必须是同一形态。 */
const CWD = resolve("/work/repo");
const ELSEWHERE = resolve("/work/other");

afterEach(async () => {
	await cleanupCli();
});

/** 写一条记录：id、cwd 默认对齐本测试的 cwd，其余字段按需覆盖。 */
async function record(
	env: CliEnv,
	id: string,
	patch: Partial<TestMetaInput> = {},
): Promise<void> {
	await env.writeMeta(
		testMeta({ runsDir: env.runsDir, id, cwd: CWD, ...patch }),
	);
}

describe("inspect", () => {
	it("lists only live runs and unremoved worktrees by default", async () => {
		const env = cliEnv({ cwd: CWD });
		await record(env, "live");
		await record(env, "asking", { status: "needs_input" });
		await record(env, "kept", {
			status: "cancelled",
			worktree: "/wt/kept",
			worktreeCleanup: "kept",
		});
		await record(env, "removed", {
			status: "cancelled",
			worktree: "/wt/removed",
			worktreeCleanup: "removed",
		});
		await record(env, "finished", { status: "done" });
		await record(env, "outside", { cwd: ELSEWHERE });

		expect(await env.run(["inspect"])).toBe(0);

		const stdout = env.out.join("\n");
		expect(env.out).toHaveLength(3);
		expect(stdout).toContain("[subagent live] running");
		expect(stdout).toContain("[subagent asking] needs_input");
		expect(stdout).toContain("[subagent kept] cancelled");
		expect(stdout).not.toContain("[subagent removed]");
		expect(stdout).not.toContain("[subagent finished]");
		expect(stdout).not.toContain("[subagent outside]");
	});

	it("adds finished records with --history, newest first", async () => {
		const env = cliEnv({ cwd: CWD });
		await record(env, "old", { status: "done", updatedAt: 10 });
		await record(env, "live", { updatedAt: 20 });
		await record(env, "fresh", { status: "failed", updatedAt: 30 });
		await record(env, "outside", {
			cwd: ELSEWHERE,
			status: "done",
			updatedAt: 40,
		});

		expect(await env.run(["inspect", "--history"])).toBe(0);

		const order = env.out.map(
			(line) => /^\[subagent (\S+)\]/.exec(line)?.[1] ?? line,
		);
		expect(order).toEqual(["fresh", "live", "old"]);
	});

	it("keeps --all across directories and combines it with --history", async () => {
		const env = cliEnv({ cwd: CWD });
		await record(env, "here", { status: "done" });
		await record(env, "there", { cwd: ELSEWHERE, status: "done" });

		expect(await env.run(["inspect", "--all"])).toBe(0);
		expect(env.out).toEqual(["(no runs)"]);

		env.out.length = 0;
		expect(await env.run(["inspect", "--all", "--history"])).toBe(0);
		const stdout = env.out.join("\n");
		expect(stdout).toContain("[subagent here]");
		expect(stdout).toContain("[subagent there]");
	});

	it("caps --history at 20 rows and prints how many there are", async () => {
		const env = cliEnv({ cwd: CWD });
		for (let index = 0; index < 23; index++) {
			await record(env, `run-${index}`, { status: "done", updatedAt: index });
		}

		expect(await env.run(["inspect", "--history"])).toBe(0);
		expect(env.out).toHaveLength(21);
		expect(env.out[0]).toContain("[subagent run-22]");
		expect(env.out.at(-1)).toBe("(showing 20 of 23)");
		const shown = env.out.join("\n");
		expect(shown).not.toContain("[subagent run-2]");
		expect(shown).not.toContain("[subagent run-1]");

		env.out.length = 0;
		expect(await env.run(["inspect", "--all", "--history"])).toBe(0);
		expect(env.out.at(-1)).toBe("(showing 20 of 23)");
	});

	it("still resolves a finished run by target", async () => {
		const env = cliEnv({ cwd: CWD });
		const meta = testMeta({
			runsDir: env.runsDir,
			id: "finished",
			cwd: CWD,
			status: "done",
			seq: 1,
		});
		await env.writeMeta(meta);
		const output = `${meta.runDir}/output-1.md`;
		await writeResult(meta.runDir, {
			seq: 1,
			state: "turn_end",
			text: "早就完成",
			output,
		});

		expect(await env.run(["inspect", "finished"])).toBe(0);
		const stdout = env.out.join("\n");
		expect(stdout).toContain("[subagent finished] done");
		expect(stdout).toContain(`runKey: ${meta.runKey}`);
		expect(stdout).toContain(`full text: ${output}`);

		env.out.length = 0;
		expect(await env.run(["inspect", "finished", "--history"])).toBe(0);
		expect(env.out).toHaveLength(4);
	});
});
